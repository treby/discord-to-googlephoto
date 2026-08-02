import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../config.js";
import type { OAuth2Client } from "../googlePhotos/client.js";
import { GoogleAuthExpiredError } from "../googlePhotos/errors.js";
import { createMemoryStore } from "../store/memoryStore.js";
import { emptySettings } from "../store/types.js";

vi.mock("../googlePhotos/client.js", () => ({
  createOAuth2Client: vi.fn(),
  buildAuthUrl: vi.fn(
    (_client: unknown, state: string) =>
      `https://accounts.google.com/o/oauth2/auth?state=${state}`,
  ),
  getAccessToken: vi.fn(),
}));

import { createOAuth2Client, getAccessToken } from "../googlePhotos/client.js";
import { createAuthService, OAUTH_CALLBACK_PATH } from "./authService.js";

const createOAuth2ClientMock = vi.mocked(createOAuth2Client);
const getAccessTokenMock = vi.mocked(getAccessToken);

const config: Config = {
  discord: {
    botToken: "token",
    successEmoji: "✅",
    errorEmoji: "❌",
  },
  google: { clientId: "gid", clientSecret: "gsecret" },
  http: { port: 3000, publicBaseUrl: "https://example.up.railway.app" },
  dataDir: "/data",
};

/** 認可コード交換用に生成される使い捨てクライアント */
function stubExchangeClient(tokens: { refresh_token?: string }) {
  const getToken = vi.fn(async () => ({ tokens }));
  createOAuth2ClientMock.mockReturnValue({ getToken } as unknown as OAuth2Client);
  return getToken;
}

function setup(initialRefreshToken: string | null = null) {
  const store = createMemoryStore({
    ...emptySettings(),
    google: { refreshToken: initialRefreshToken },
  });
  const setCredentials = vi.fn();
  const liveClient = { setCredentials } as unknown as OAuth2Client;
  const service = createAuthService({ config, store, liveClient });
  return { store, service, setCredentials };
}

/** start() が返すURLからstateを取り出す */
function stateFromUrl(url: string): string {
  return new URL(url).searchParams.get("state") as string;
}

describe("createAuthService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createOAuth2ClientMock.mockReturnValue({} as unknown as OAuth2Client);
  });

  describe("start", () => {
    it("公開URLをリダイレクト先にしたクライアントで認可URLを作る", () => {
      const { service } = setup();

      service.start("user-1");

      expect(createOAuth2ClientMock).toHaveBeenCalledWith(
        expect.objectContaining({
          redirectUri: `https://example.up.railway.app${OAUTH_CALLBACK_PATH}`,
        }),
      );
    });

    it("呼ぶたびに異なるstateを発行する", () => {
      const { service } = setup();

      const first = stateFromUrl(service.start("user-1"));
      const second = stateFromUrl(service.start("user-1"));

      expect(first).not.toBe(second);
    });
  });

  describe("complete", () => {
    it("refresh tokenを保存し、稼働中のクライアントへ即時反映する", async () => {
      const { service, store, setCredentials } = setup();
      const state = stateFromUrl(service.start("user-1"));
      stubExchangeClient({ refresh_token: "new-refresh" });

      const result = await service.complete("auth-code", state);

      expect(result.discordUserId).toBe("user-1");
      expect(store.get().google.refreshToken).toBe("new-refresh");
      expect(setCredentials).toHaveBeenCalledWith({
        refresh_token: "new-refresh",
      });
    });

    it("未知のstateは拒否する", async () => {
      const { service, store } = setup();
      stubExchangeClient({ refresh_token: "new-refresh" });

      await expect(service.complete("auth-code", "bogus-state")).rejects.toThrow(
        /state/,
      );
      expect(store.get().google.refreshToken).toBeNull();
    });

    it("stateはワンタイムで、2回目は拒否される", async () => {
      const { service } = setup();
      const state = stateFromUrl(service.start("user-1"));
      stubExchangeClient({ refresh_token: "new-refresh" });

      await service.complete("auth-code", state);

      await expect(service.complete("auth-code", state)).rejects.toThrow(/state/);
    });

    it("refresh_tokenが返らなければ保存せず、対処方法を示すエラーになる", async () => {
      const { service, store, setCredentials } = setup();
      const state = stateFromUrl(service.start("user-1"));
      stubExchangeClient({});

      await expect(service.complete("auth-code", state)).rejects.toThrow(
        /アクセス権を削除/,
      );
      expect(store.get().google.refreshToken).toBeNull();
      expect(setCredentials).not.toHaveBeenCalled();
    });

    it("交換に失敗してもstateは消費される（使い回しを許さない）", async () => {
      const { service } = setup();
      const state = stateFromUrl(service.start("user-1"));
      createOAuth2ClientMock.mockReturnValue({
        getToken: vi.fn(async () => {
          throw new Error("invalid code");
        }),
      } as unknown as OAuth2Client);

      await expect(service.complete("bad-code", state)).rejects.toThrow();
      await expect(service.complete("bad-code", state)).rejects.toThrow(/state/);
    });
  });

  describe("status", () => {
    it("未認可なら configured=false", async () => {
      const { service } = setup(null);

      expect(await service.status()).toEqual({ configured: false, valid: false });
    });

    it("トークン更新に成功すれば valid=true", async () => {
      const { service } = setup("existing");
      getAccessTokenMock.mockResolvedValue("access-token");

      expect(await service.status()).toEqual({ configured: true, valid: true });
    });

    it("失効していれば valid=false と理由を返す", async () => {
      const { service } = setup("existing");
      getAccessTokenMock.mockRejectedValue(
        new GoogleAuthExpiredError("revoked"),
      );

      const status = await service.status();

      expect(status.configured).toBe(true);
      expect(status.valid).toBe(false);
      expect(status.error).toContain("失効");
    });
  });
});
