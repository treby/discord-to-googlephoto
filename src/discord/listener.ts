import type { Attachment, Message } from "discord.js";
import exifr from "exifr";
import type { OAuth2Client } from "../googlePhotos/client.js";
import { GoogleAuthExpiredError } from "../googlePhotos/errors.js";
import { uploadMediaToAlbum } from "../googlePhotos/uploader.js";
import { albumIdForChannel } from "../store/queries.js";
import type { SettingsStore } from "../store/types.js";
import type { AuthNotifier } from "./authNotifier.js";
import { react } from "./reactions.js";
import { logger } from "../utils/logger.js";

const SUPPORTED_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
] as const;

/** Google Photos APIのuploadMedia制約として200MBを超える添付はスキップ(エラー扱い) */
const MAX_FILE_SIZE_BYTES = 200 * 1024 * 1024;

export interface ListenerDeps {
  auth: OAuth2Client;
  store: SettingsStore;
  successEmoji: string;
  errorEmoji: string;
  authNotifier: AuthNotifier;
}

interface MediaAttachment {
  attachment: Attachment;
  /** "image/png; charset=..." 形式から主要部のみ取り出した値 */
  contentType: string;
}

export function toMediaAttachment(attachment: Attachment): MediaAttachment | null {
  const type = attachment.contentType?.split(";")[0]?.trim().toLowerCase();
  if (!type || !(SUPPORTED_CONTENT_TYPES as readonly string[]).includes(type)) {
    return null;
  }
  return { attachment, contentType: type };
}

async function downloadAttachment(attachment: Attachment): Promise<Buffer> {
  const response = await fetch(attachment.url);
  if (!response.ok) {
    throw new Error(
      `Failed to download attachment: HTTP ${response.status} (${attachment.url})`,
    );
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * 画像のEXIFから撮影日時を取り出す。EXIFを持たない画像・動画・解析失敗時はnull。
 */
export async function extractCaptureDate(
  data: Buffer,
  contentType: string,
): Promise<Date | null> {
  if (!contentType.startsWith("image/")) return null;
  try {
    const exif = await exifr.parse(data, ["DateTimeOriginal", "CreateDate"]);
    const date: unknown = exif?.DateTimeOriginal ?? exif?.CreateDate;
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
  } catch {
    return null;
  }
}

/** Google Photos APIのmediaItem.descriptionの上限 */
const MAX_DESCRIPTION_LENGTH = 1000;

/**
 * 例:
 *   今日の散歩で撮った
 *   撮影者: treby / 撮影日時: 2026/07/14 23:15:00 / URL: https://discord.com/channels/...
 * 撮影日時が取れない場合: "作成者: treby / URL: https://discord.com/channels/..."
 * 本文が空の場合は1行目ごと省く。
 */
export function buildDescription(message: Message, captureDate: Date | null): string {
  const displayName =
    message.member?.displayName ?? message.author.displayName;
  const authorLabel = captureDate ? "撮影者" : "作成者";
  const parts: string[] = [`${authorLabel}: ${displayName}`];
  if (captureDate) {
    const pad = (n: number) => String(n).padStart(2, "0");
    parts.push(
      `撮影日時: ${captureDate.getFullYear()}/${pad(captureDate.getMonth() + 1)}/${pad(captureDate.getDate())} ` +
        `${pad(captureDate.getHours())}:${pad(captureDate.getMinutes())}:${pad(captureDate.getSeconds())}`,
    );
  }
  parts.push(`URL: ${message.url}`);
  const meta = parts.join(" / ");

  // メンションを "<@123>" ではなく表示名で残したいのでcleanContentを使う
  const body = (message.cleanContent ?? "").trim();
  if (!body) return meta;
  // 上限を超える場合はメタ情報を優先し、本文側を切り詰める
  const budget = MAX_DESCRIPTION_LENGTH - meta.length - 1; // 1 = 区切りの改行
  if (budget < 2) return meta;
  const head = body.length > budget ? `${body.slice(0, budget - 1)}…` : body;
  return `${head}\n${meta}`;
}

async function processAttachment(
  auth: OAuth2Client,
  albumId: string,
  message: Message,
  media: MediaAttachment,
): Promise<void> {
  const { attachment, contentType } = media;
  if (attachment.size > MAX_FILE_SIZE_BYTES) {
    throw new Error(
      `Attachment too large: ${attachment.size} bytes (max ${MAX_FILE_SIZE_BYTES})`,
    );
  }
  const data = await downloadAttachment(attachment);
  const captureDate = await extractCaptureDate(data, contentType);
  await uploadMediaToAlbum(auth, albumId, {
    data,
    contentType,
    fileName: attachment.name,
    description: buildDescription(message, captureDate),
  });
}

/**
 * messageCreateイベントハンドラを生成する。
 * 例外はすべてここで捕捉し、gateway接続を維持する。
 */
export function createMessageListener(deps: ListenerDeps) {
  return async (message: Message): Promise<void> => {
    try {
      // ウォッチ対象と連携先アルバムは実行中に変わりうるので、毎回ストアを引く
      const albumId = albumIdForChannel(deps.store.get(), message.channelId);
      if (!albumId) return;
      if (message.author.bot) return;

      const media = [...message.attachments.values()]
        .map(toMediaAttachment)
        .filter((item): item is MediaAttachment => item !== null);
      if (media.length === 0) {
        logger.debug("No supported media attachments, skipping", {
          messageId: message.id,
        });
        return;
      }

      logger.info("Processing media attachments", {
        messageId: message.id,
        channelId: message.channelId,
        albumId,
        author: message.author.tag,
        count: media.length,
      });

      const results = await Promise.allSettled(
        media.map((item) =>
          processAttachment(deps.auth, albumId, message, item),
        ),
      );

      let failureCount = 0;
      let authExpired = false;
      results.forEach((result, i) => {
        if (result.status === "rejected") {
          failureCount++;
          if (result.reason instanceof GoogleAuthExpiredError) authExpired = true;
          logger.error("Attachment upload failed", {
            messageId: message.id,
            channelId: message.channelId,
            fileName: media[i].attachment.name,
            error: result.reason,
          });
        }
      });

      if (failureCount === 0) {
        logger.info("All attachments uploaded successfully", {
          messageId: message.id,
          count: media.length,
        });
        await react(message, deps.successEmoji);
        return;
      }

      await react(message, deps.errorEmoji);
      // 失効はユーザー操作でしか直せないため、ログではなくDiscord上で知らせる
      if (authExpired) {
        await deps.authNotifier.notifyExpired(message);
      }
    } catch (error) {
      // ハンドラ内の想定外エラーでプロセスを落とさない
      logger.error("Unhandled error in message listener", {
        messageId: message.id,
        channelId: message.channelId,
        error,
      });
      await react(message, deps.errorEmoji);
    }
  };
}
