import {
  PermissionFlagsBits,
  type APIEmbed,
  type APIEmbedField,
  type AutocompleteInteraction,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
} from "discord.js";
import type { CommandContext } from "./types.js";

/** メディアのウォッチに必要なチャンネル権限 */
export const REQUIRED_CHANNEL_PERMISSIONS = [
  { flag: PermissionFlagsBits.ViewChannel, label: "View Channel" },
  { flag: PermissionFlagsBits.ReadMessageHistory, label: "Read Message History" },
  { flag: PermissionFlagsBits.AddReactions, label: "Add Reactions" },
] as const;

/** Discordのメッセージ長上限 */
const MESSAGE_LIMIT = 2000;

/** Embedフィールド名の上限 */
const EMBED_FIELD_NAME_LIMIT = 256;
/** Embedフィールド値の上限 */
const EMBED_FIELD_VALUE_LIMIT = 1024;
/** 1つのEmbedに載せられるフィールド数の上限 */
const EMBED_FIELD_COUNT_LIMIT = 25;
/** 1メッセージに添付できるEmbed数の上限 */
const MESSAGE_EMBED_COUNT_LIMIT = 10;
/** 1メッセージ内の全Embed合算の文字数上限 */
const MESSAGE_EMBED_CHAR_LIMIT = 6000;

/** 上限を超える場合にnoticeを付けて切り詰める */
function truncate(text: string, limit: number, notice: string): string {
  if (text.length <= limit) return text;
  let cut = text.slice(0, limit - notice.length);
  // slice はUTF-16コード単位で切るため、絵文字などサロゲートペアの途中で切れうる。
  // 末尾が上位サロゲートなら1単位削り、孤立サロゲートが残らないようにする
  const lastCode = cut.charCodeAt(cut.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    cut = cut.slice(0, -1);
  }
  return cut + notice;
}

/** 一覧が長くなった場合に、上限超過でAPIエラーになるのを防ぐ。 */
export function truncateForDiscord(text: string): string {
  return truncate(text, MESSAGE_LIMIT, "\n…(件数が多いため以下省略)");
}

/**
 * フィールドの一覧をDiscordの上限に収まるようEmbedへ分割する。
 *
 * フィールド名・値はそれぞれの上限で切り詰め、25件ごとにEmbedを分ける。
 * Embed数または合算文字数の上限に達したら残りを打ち切り truncated: true を返す。
 */
export function buildFieldEmbeds(rawFields: APIEmbedField[]): {
  embeds: APIEmbed[];
  truncated: boolean;
} {
  const embeds: Array<{ fields: APIEmbedField[] }> = [];
  let totalChars = 0;
  for (const raw of rawFields) {
    const field: APIEmbedField = {
      name: truncate(raw.name, EMBED_FIELD_NAME_LIMIT, "…"),
      value: truncate(raw.value, EMBED_FIELD_VALUE_LIMIT, "…"),
    };
    totalChars += field.name.length + field.value.length;
    const capacityFull =
      embeds.length === MESSAGE_EMBED_COUNT_LIMIT &&
      embeds.at(-1)?.fields.length === EMBED_FIELD_COUNT_LIMIT;
    if (totalChars > MESSAGE_EMBED_CHAR_LIMIT || capacityFull) {
      return { embeds, truncated: true };
    }
    const last = embeds.at(-1);
    if (!last || last.fields.length === EMBED_FIELD_COUNT_LIMIT) {
      embeds.push({ fields: [field] });
    } else {
      last.fields.push(field);
    }
  }
  return { embeds, truncated: false };
}

/**
 * Bot自身のGuildMemberを解決する。
 *
 * permissionsFor() にユーザーIDを渡すとキャッシュ参照のみで解決されるため、
 * 未キャッシュだと権限がnull扱いになり「全権限が不足」と誤判定される。
 * 確実にGuildMemberを得るため、キャッシュに無ければfetchする。
 */
export async function resolveBotMember(guild: Guild): Promise<GuildMember> {
  return guild.members.me ?? (await guild.members.fetchMe());
}

/**
 * Botが対象チャンネルで不足している権限名を返す。
 *
 * これが無いと「登録はできたのに何も反応しない」という気づきにくい状態になるため、
 * ウォッチを開始する時点で検出する。
 */
export function missingChannelPermissions(
  channel: GuildBasedChannel,
  botMember: GuildMember,
): string[] {
  const permissions = channel.permissionsFor(botMember);
  if (!permissions) return REQUIRED_CHANNEL_PERMISSIONS.map((p) => p.label);
  return REQUIRED_CHANNEL_PERMISSIONS.filter(
    (p) => !permissions.has(p.flag),
  ).map((p) => p.label);
}

/** unknown型のエラーから表示用メッセージを取り出す */
export function formatErrorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Google API呼び出し失敗の定型応答（/auth status への誘導つき） */
export function googleFailureMessage(prefix: string, error: unknown): string {
  return (
    `${prefix}に失敗しました。\`/auth status\` で認可状態を確認してください。\n` +
    `詳細: ${formatErrorDetail(error)}`
  );
}

/** アルバム識別子オプション用のオートコンプリート応答。 */
export async function respondAlbumAutocomplete(
  interaction: AutocompleteInteraction,
  ctx: CommandContext,
): Promise<void> {
  const focused = interaction.options.getFocused().toLowerCase();
  const choices = ctx.store
    .get()
    .albums.filter(
      (album) =>
        album.alias.toLowerCase().includes(focused) ||
        album.title.toLowerCase().includes(focused),
    )
    // Discordのオートコンプリートは最大25件
    .slice(0, 25)
    .map((album) => ({
      name: `${album.alias} — ${album.title}`.slice(0, 100),
      value: album.alias,
    }));
  await interaction.respond(choices);
}
