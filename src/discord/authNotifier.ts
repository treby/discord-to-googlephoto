import type { Message } from "discord.js";
import { logger } from "../utils/logger.js";

/** 同じ内容を連投しないためのクールダウン */
const DEFAULT_COOLDOWN_MS = 60 * 60 * 1000;

export interface AuthNotifier {
  /** refresh token失効を検知したときに、再認可を促すメッセージを投稿する */
  notifyExpired(message: Message): Promise<void>;
}

/**
 * 認可切れをDiscord上で知らせる。
 *
 * 添付が複数あるメッセージや連続投稿では同じ失敗が一度に何件も発生するため、
 * クールダウンを挟んで通知が溢れないようにしている。
 */
export function createAuthNotifier(
  options: { cooldownMs?: number; now?: () => number } = {},
): AuthNotifier {
  const cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  const now = options.now ?? (() => Date.now());
  // チャンネルごとの最終通知時刻。単一の時刻だと、あるチャンネルで通知した直後に
  // 別チャンネルで起きた失敗がリアクション❌のみになり気づけない。
  // エントリ数はウォッチ対象チャンネル数で自然に有界なので、掃除は不要
  const lastNotifiedAt = new Map<string, number>();

  return {
    async notifyExpired(message) {
      const current = now();
      // 「まだ一度も通知していない」を表す。0だと now=0 の初回が抑制されてしまう
      const last =
        lastNotifiedAt.get(message.channelId) ?? Number.NEGATIVE_INFINITY;
      if (current - last < cooldownMs) {
        logger.debug("Suppressed duplicate auth expiry notification", {
          channelId: message.channelId,
        });
        return;
      }
      lastNotifiedAt.set(message.channelId, current);

      try {
        await message.reply(
          "⚠️ Google Photosの認可が失効しているため、アップロードできませんでした。\n" +
            "`/auth start` を実行して再認可してください。" +
            "（再認可後、このメッセージにもう一度添付し直すとアップロードされます）",
        );
      } catch (error) {
        // 通知の失敗でメッセージ処理を巻き込まない
        logger.error("Failed to post auth expiry notification", {
          messageId: message.id,
          error,
        });
      }
    },
  };
}
