import type { AlbumEntry, SettingsData } from "./types.js";

/**
 * SettingsData に対する純粋な参照・整形ヘルパー。
 * I/Oを持たないのでそのままユニットテストできる。
 */

/**
 * 別名として使える文字に正規化する
 * （小文字英数字・ハイフン・日本語（ひらがな・カタカナ・漢字・々〆〇））。
 */
export function normalizeAlias(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    // 々(U+3005)〆(U+3006)〇(U+3007)はCJK記号ブロックのため、かな・漢字の範囲とは別に許可する
    .replace(/[^a-z0-9\-々-〇぀-ヿ一-鿿]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * タイトルから別名の候補を作る。正規化の結果が空になる場合や
 * 既存と衝突する場合は連番を足してユニークにする。
 */
export function deriveUniqueAlias(data: SettingsData, source: string): string {
  const base = normalizeAlias(source) || "album";
  if (!findAlbumByAlias(data, base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!findAlbumByAlias(data, candidate)) return candidate;
  }
}

export function findAlbumByAlias(
  data: SettingsData,
  alias: string,
): AlbumEntry | undefined {
  const normalized = normalizeAlias(alias);
  return data.albums.find((album) => album.alias === normalized);
}

export function findAlbumById(
  data: SettingsData,
  albumId: string,
): AlbumEntry | undefined {
  return data.albums.find((album) => album.id === albumId);
}

/** 指定チャンネルがウォッチ対象なら、連携先アルバムのIDを返す。 */
export function albumIdForChannel(
  data: SettingsData,
  channelId: string,
): string | undefined {
  return data.channels.find((link) => link.channelId === channelId)?.albumId;
}

/** 指定アルバムを連携先にしているチャンネルIDの一覧。 */
export function channelIdsForAlbum(
  data: SettingsData,
  albumId: string,
): string[] {
  return data.channels
    .filter((link) => link.albumId === albumId)
    .map((link) => link.channelId);
}
