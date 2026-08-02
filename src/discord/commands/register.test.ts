import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "discord.js";

const putMock = vi.fn();

// RESTだけ差し替える。コマンド定義のビルダーは本物が必要なので部分モックにする
vi.mock("discord.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("discord.js")>();
  class FakeREST {
    setToken() {
      return this;
    }
    put(...args: unknown[]) {
      return putMock(...args);
    }
  }
  return { ...actual, REST: FakeREST };
});

import { commandModules } from "./index.js";
import {
  registerCommandsForClient,
  registerGuildCommands,
} from "./register.js";

/** ready済みクライアントの最小フェイク */
function fakeClient(guildIds: string[]): Client<true> {
  return {
    application: { id: "app-1" },
    guilds: {
      cache: new Map(guildIds.map((id) => [id, { id }])),
    },
  } as unknown as Client<true>;
}

describe("registerGuildCommands", () => {
  beforeEach(() => {
    putMock.mockReset();
    putMock.mockResolvedValue(undefined);
  });

  it("アプリケーションIDとサーバーIDを含むルートへ全コマンドを送る", async () => {
    await registerGuildCommands({
      token: "bot-token",
      applicationId: "app-1",
      guildId: "guild-1",
    });

    expect(putMock).toHaveBeenCalledTimes(1);
    const [route, options] = putMock.mock.calls[0];
    expect(route).toBe("/applications/app-1/guilds/guild-1/commands");
    expect((options as { body: unknown[] }).body).toHaveLength(
      commandModules.length,
    );
  });

  it("登録するコマンド名は /auth /channels /albums", async () => {
    await registerGuildCommands({
      token: "bot-token",
      applicationId: "app-1",
      guildId: "guild-1",
    });

    const body = putMock.mock.calls[0][1] as { body: Array<{ name: string }> };
    expect(body.body.map((c) => c.name).sort()).toEqual([
      "albums",
      "auth",
      "channels",
    ]);
  });
});

describe("registerCommandsForClient", () => {
  beforeEach(() => {
    putMock.mockReset();
    putMock.mockResolvedValue(undefined);
  });

  it("環境変数なしで、参加している全サーバーへ登録する", async () => {
    await registerCommandsForClient(fakeClient(["g1", "g2"]), "bot-token");

    expect(putMock).toHaveBeenCalledTimes(2);
    expect(putMock.mock.calls.map((call) => call[0])).toEqual([
      "/applications/app-1/guilds/g1/commands",
      "/applications/app-1/guilds/g2/commands",
    ]);
  });

  it("1つのサーバーで失敗しても残りの登録は続行する", async () => {
    putMock
      .mockRejectedValueOnce(new Error("Missing Access"))
      .mockResolvedValueOnce(undefined);

    await expect(
      registerCommandsForClient(fakeClient(["g1", "g2"]), "bot-token"),
    ).resolves.toBeUndefined();

    expect(putMock).toHaveBeenCalledTimes(2);
  });

  it("どのサーバーにも入っていなければ何も送らない", async () => {
    await registerCommandsForClient(fakeClient([]), "bot-token");

    expect(putMock).not.toHaveBeenCalled();
  });
});
