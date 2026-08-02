import { z } from "zod";

/**
 * 永続化されるアプリ設定のスキーマ。
 *
 * 「起動時に決まる秘密情報」は引き続き環境変数(.env / Railway variables)が持ち、
 * ここには「Discord上の操作で実行中に変更されうる値」だけを置く。
 */

export const albumEntrySchema = z.object({
  /** Google Photos のアルバムID。不変でAPIの実キーになるため、参照はすべてこれで行う */
  id: z.string().min(1),
  /** コマンドで打つためのローカル別名。ストア内で一意 */
  alias: z.string().min(1),
  title: z.string().min(1),
  productUrl: z.string().optional(),
});

export const channelLinkSchema = z.object({
  channelId: z.string().regex(/^\d+$/),
  albumId: z.string().min(1),
});

export const settingsSchema = z
  .object({
    version: z.literal(1),
    google: z.object({
      refreshToken: z.string().min(1).nullable(),
    }),
    albums: z.array(albumEntrySchema),
    channels: z.array(channelLinkSchema),
  })
  // 別名・アルバムID・チャンネルIDの一意性は参照解決の前提なので、不変条件として検証する。
  // 重複したまま永続化されると findAlbumByAlias 等が先勝ちで解決され、原因に気づきにくい
  .superRefine((data, ctx) => {
    detectDuplicates(
      ctx,
      data.albums.map((album, i) => ({
        key: album.alias,
        path: ["albums", i, "alias"],
        message: `別名 "${album.alias}" が重複しています`,
      })),
    );
    detectDuplicates(
      ctx,
      data.albums.map((album, i) => ({
        key: album.id,
        path: ["albums", i, "id"],
        message: `アルバムID "${album.id}" が重複しています`,
      })),
    );
    detectDuplicates(
      ctx,
      data.channels.map((link, i) => ({
        key: link.channelId,
        path: ["channels", i, "channelId"],
        message: `チャンネルID "${link.channelId}" が重複しています`,
      })),
    );
  });

/** 2回目以降の出現をissueとして報告する（初出はそのまま許す） */
function detectDuplicates(
  ctx: z.RefinementCtx,
  entries: Array<{ key: string; path: (string | number)[]; message: string }>,
): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: entry.path,
        message: entry.message,
      });
    }
    seen.add(entry.key);
  }
}

export type AlbumEntry = z.infer<typeof albumEntrySchema>;
export type ChannelLink = z.infer<typeof channelLinkSchema>;
export type SettingsData = z.infer<typeof settingsSchema>;

export function emptySettings(): SettingsData {
  return {
    version: 1,
    google: { refreshToken: null },
    albums: [],
    channels: [],
  };
}

/**
 * 現在の設定に変更を適用した新しい設定を作る。
 *
 * 元のオブジェクトはコピー（structuredClone）に対して変更するため、
 * mutate内で例外が出ても引数の current は影響を受けない。
 * スキーマ検証に通らなければthrowし、その場合も current は変わらない。
 */
export function buildNextSettings(
  current: SettingsData,
  mutate: (data: SettingsData) => void,
): SettingsData {
  const draft = structuredClone(current);
  mutate(draft);
  settingsSchema.parse(draft);
  return draft;
}

/**
 * 設定の読み書き。実装はJSONファイル(本番)とインメモリ(テスト)の2種類。
 *
 * get() は同期。起動時に一度だけ読み込んだ内容をメモリに保持し、
 * update() で変更と永続化を同時に行う契約にしている
 * （コマンドハンドラ側がロードの成否を毎回気にしなくて済むようにするため）。
 *
 * get() が返すのは内部状態への参照。読み取り専用として扱い、
 * 変更は必ず update() 経由で行うこと（直接書き換えても永続化されない）。
 */
export interface SettingsStore {
  get(): SettingsData;
  update(mutate: (data: SettingsData) => void): Promise<void>;
}
