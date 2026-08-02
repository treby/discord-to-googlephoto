import {
  PermissionFlagsBits,
  type AutocompleteInteraction,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
} from "discord.js";
import { channelIdsForAlbum } from "../../store/queries.js";
import type { AlbumEntry, SettingsData } from "../../store/types.js";
import type { CommandContext } from "./types.js";

/** メディアのウォッチに必要なチャンネル権限 */
export const REQUIRED_CHANNEL_PERMISSIONS = [
  { flag: PermissionFlagsBits.ViewChannel, label: "View Channel" },
  { flag: PermissionFlagsBits.ReadMessageHistory, label: "Read Message History" },
  { flag: PermissionFlagsBits.AddReactions, label: "Add Reactions" },
] as const;

/** Discordのメッセージ長上限 */
const MESSAGE_LIMIT = 2000;

/** 一覧が長くなった場合に、上限超過でAPIエラーになるのを防ぐ。 */
export function truncateForDiscord(text: string): string {
  if (text.length <= MESSAGE_LIMIT) return text;
  const notice = "\n…(件数が多いため以下省略)";
  let cut = text.slice(0, MESSAGE_LIMIT - notice.length);
  // slice はUTF-16コード単位で切るため、絵文字などサロゲートペアの途中で切れうる。
  // 末尾が上位サロゲートなら1単位削り、孤立サロゲートが残らないようにする
  const lastCode = cut.charCodeAt(cut.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    cut = cut.slice(0, -1);
  }
  return cut + notice;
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

/** アルバム1件を一覧向けの1行に整形する。 */
export function formatAlbumLine(
  data: SettingsData,
  album: AlbumEntry,
): string {
  const linked = channelIdsForAlbum(data, album.id);
  const channels =
    linked.length > 0
      ? linked.map((id) => `<#${id}>`).join(" ")
      : "連携なし";
  const url = album.productUrl ? `\n  ${album.productUrl}` : "";
  return `**\`${album.alias}\`** — ${album.title}\n  連携元: ${channels}${url}`;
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
