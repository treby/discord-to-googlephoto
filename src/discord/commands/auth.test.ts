import type { ChatInputCommandInteraction } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthService, AuthStatus } from "../../auth/authService.js";
import type { Config } from "../../config.js";
import type { OAuth2Client } from "../../googlePhotos/client.js";
import { createMemoryStore } from "../../store/memoryStore.js";
import { authCommand } from "./auth.js";
import { replyText } from "./testSupport.js";
import type { CommandContext } from "./types.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth?state=abc";
const USER_ID = "user-123";

function makeContext(authService: Partial<AuthService>): CommandContext {
  return {
    config: {} as Config,
    store: createMemoryStore(),
    auth: {} as OAuth2Client,
    authService: authService as AuthService,
  };
}

function fakeInteraction(subcommand: string) {
  const editReply = vi.fn(async () => undefined);
  return {
    interaction: {
      user: { id: USER_ID },
      options: {
        getSubcommand: () => subcommand,
      },
      editReply,
    } as unknown as ChatInputCommandInteraction,
    editReply,
  };
}

describe("/auth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("start", () => {
    it("実行ユーザーIDで認可フローを開始し、URLを応答する", async () => {
      const start = vi.fn(() => AUTH_URL);
      const { interaction, editReply } = fakeInteraction("start");

      await authCommand.execute(interaction, makeContext({ start }));

      expect(start).toHaveBeenCalledWith(USER_ID);
      expect(replyText(editReply)).toContain(AUTH_URL);
    });
  });

  describe("status", () => {
    const statusContext = (status: AuthStatus) =>
      makeContext({ status: vi.fn(async () => status) });

    it("未認可なら /auth start を案内する", async () => {
      const { interaction, editReply } = fakeInteraction("status");

      await authCommand.execute(
        interaction,
        statusContext({ configured: false, valid: false }),
      );

      const text = replyText(editReply);
      expect(text).toContain("未認可");
      expect(text).toContain("/auth start");
    });

    it("認可済み・有効なら認可済みと応答する", async () => {
      const { interaction, editReply } = fakeInteraction("status");

      await authCommand.execute(
        interaction,
        statusContext({ configured: true, valid: true }),
      );

      expect(replyText(editReply)).toContain("認可済み");
    });

    it("認可済み・失効なら原因と再認可を案内する", async () => {
      const { interaction, editReply } = fakeInteraction("status");

      await authCommand.execute(
        interaction,
        statusContext({
          configured: true,
          valid: false,
          error: "refresh token が失効しています",
        }),
      );

      const text = replyText(editReply);
      expect(text).toContain("refresh token が失効しています");
      expect(text).toContain("/auth start");
    });
  });
});
