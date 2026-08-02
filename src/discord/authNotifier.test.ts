import { describe, expect, it, vi } from "vitest";
import type { Message } from "discord.js";
import { createAuthNotifier } from "./authNotifier.js";

function fakeMessage(options: {
  channelId?: string;
  replyImpl?: () => Promise<unknown>;
} = {}): Message {
  return {
    id: "msg-1",
    channelId: options.channelId ?? "channel-1",
    reply: vi.fn(options.replyImpl ?? (async () => undefined)),
  } as unknown as Message;
}

describe("createAuthNotifier", () => {
  it("再認可を促すメッセージを返信する", async () => {
    const notifier = createAuthNotifier();
    const message = fakeMessage();

    await notifier.notifyExpired(message);

    expect(message.reply).toHaveBeenCalledTimes(1);
    expect(vi.mocked(message.reply).mock.calls[0][0]).toContain("/auth start");
  });

  it("同一チャンネルではクールダウン中の重複通知は抑制される", async () => {
    let now = 0;
    const notifier = createAuthNotifier({ cooldownMs: 1000, now: () => now });
    const first = fakeMessage({ channelId: "channel-a" });
    const second = fakeMessage({ channelId: "channel-a" });

    await notifier.notifyExpired(first);
    now = 500;
    await notifier.notifyExpired(second);

    expect(first.reply).toHaveBeenCalledTimes(1);
    expect(second.reply).not.toHaveBeenCalled();
  });

  it("別チャンネルの失敗はクールダウン中でも即座に通知される", async () => {
    let now = 0;
    const notifier = createAuthNotifier({ cooldownMs: 1000, now: () => now });
    const channelA = fakeMessage({ channelId: "channel-a" });
    const channelB = fakeMessage({ channelId: "channel-b" });

    await notifier.notifyExpired(channelA);
    now = 100;
    await notifier.notifyExpired(channelB);

    expect(channelA.reply).toHaveBeenCalledTimes(1);
    expect(channelB.reply).toHaveBeenCalledTimes(1);
  });

  it("クールダウンを過ぎれば再び通知される", async () => {
    let now = 0;
    const notifier = createAuthNotifier({ cooldownMs: 1000, now: () => now });
    const first = fakeMessage({ channelId: "channel-a" });
    const second = fakeMessage({ channelId: "channel-a" });

    await notifier.notifyExpired(first);
    now = 1500;
    await notifier.notifyExpired(second);

    expect(second.reply).toHaveBeenCalledTimes(1);
  });

  it("返信に失敗しても例外を外に漏らさない", async () => {
    const notifier = createAuthNotifier();
    const message = fakeMessage({
      replyImpl: async () => {
        throw new Error("Missing Permissions");
      },
    });

    await expect(notifier.notifyExpired(message)).resolves.toBeUndefined();
  });
});
