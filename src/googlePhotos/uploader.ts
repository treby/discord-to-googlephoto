import type { OAuth2Client } from "./client.js";
import { NonRetryableError } from "./errors.js";
import { logger } from "../utils/logger.js";
import { photosRequest } from "./transport.js";

export { GoogleAuthExpiredError, NonRetryableError } from "./errors.js";

/**
 * Step 1: バイナリをアップロードして uploadToken を得る。
 * https://photoslibrary.googleapis.com/v1/uploads
 */
export async function uploadBytes(
  auth: OAuth2Client,
  data: Buffer,
  contentType: string,
): Promise<string> {
  const response = await photosRequest(auth, {
    label: "uploadBytes",
    method: "POST",
    path: "/uploads",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Goog-Upload-Content-Type": contentType,
      "X-Goog-Upload-Protocol": "raw",
    },
    body: new Uint8Array(data),
  });
  const uploadToken = await response.text();
  if (!uploadToken) {
    throw new NonRetryableError("uploadBytes: empty upload token returned");
  }
  return uploadToken;
}

export interface NewMediaItem {
  uploadToken: string;
  fileName: string;
  description?: string;
}

interface BatchCreateResponse {
  newMediaItemResults?: Array<{
    uploadToken: string;
    status?: { code?: number; message?: string };
    mediaItem?: { id: string; filename?: string };
  }>;
}

/**
 * Step 2: mediaItems.batchCreate でメディアアイテムを作成し、
 * 同時に指定アルバムへ追加する。
 * 一部アイテムの失敗もエラーとして扱う（呼び出し側でメッセージ単位の成否を判定するため）。
 */
export async function createMediaItems(
  auth: OAuth2Client,
  albumId: string,
  items: NewMediaItem[],
): Promise<void> {
  if (items.length === 0) return;

  const response = await photosRequest(auth, {
    label: "batchCreate",
    method: "POST",
    path: "/mediaItems:batchCreate",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      albumId,
      newMediaItems: items.map((item) => ({
        description: item.description,
        simpleMediaItem: {
          uploadToken: item.uploadToken,
          fileName: item.fileName,
        },
      })),
    }),
  });
  const result = (await response.json()) as BatchCreateResponse;

  const failed = (result.newMediaItemResults ?? []).filter(
    // 成功時 status.code は 0 または未設定
    (r) => r.status?.code !== undefined && r.status.code !== 0,
  );
  if (failed.length > 0) {
    throw new NonRetryableError(
      `batchCreate: ${failed.length} item(s) failed: ` +
        failed.map((f) => f.status?.message ?? "unknown error").join("; "),
    );
  }
}

/**
 * 画像・動画1件をアップロードしてアルバムへ追加する（2ステップをまとめたヘルパー）。
 */
export async function uploadMediaToAlbum(
  auth: OAuth2Client,
  albumId: string,
  media: {
    data: Buffer;
    contentType: string;
    fileName: string;
    description?: string;
  },
): Promise<void> {
  const uploadToken = await uploadBytes(auth, media.data, media.contentType);
  await createMediaItems(auth, albumId, [
    {
      uploadToken,
      fileName: media.fileName,
      description: media.description,
    },
  ]);
}

export interface RemoteAlbum {
  id: string;
  title: string;
  productUrl?: string;
  mediaItemsCount?: string;
}

/**
 * アルバムを新規作成してIDとタイトルを返す。
 * photoslibrary.appendonly スコープで作成でき、本アプリが作成したアルバムのみ
 * batchCreate の albumId に指定できる。
 */
export async function createAlbum(
  auth: OAuth2Client,
  title: string,
): Promise<RemoteAlbum> {
  const response = await photosRequest(auth, {
    label: "createAlbum",
    method: "POST",
    path: "/albums",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ album: { title } }),
  });
  return (await response.json()) as RemoteAlbum;
}

/**
 * アルバム1件をIDで取得する。
 * photoslibrary.readonly.appcreateddata スコープが必要で、
 * このアプリ（同じGoogle Cloudプロジェクト）が作成したアルバム以外は
 * 存在していても 400 / 404 になる。
 */
export async function getAlbum(
  auth: OAuth2Client,
  albumId: string,
): Promise<RemoteAlbum> {
  const response = await photosRequest(auth, {
    label: "getAlbum",
    method: "GET",
    path: `/albums/${encodeURIComponent(albumId)}`,
  });
  return (await response.json()) as RemoteAlbum;
}

interface ListAlbumsResponse {
  albums?: RemoteAlbum[];
  nextPageToken?: string;
}

/**
 * このアプリが作成したアルバムを全件取得する。
 * photoslibrary.readonly.appcreateddata スコープが必要（appendonly だけでは403）。
 *
 * excludeNonAppCreatedData は指定しない。メディアアイテム単位のフィルタとして
 * 働き、アプリ作成でも空のアルバムが一覧から除外されてしまうため。
 * スコープの制約により、指定しなくても結果はアプリ作成のアルバムに限られる。
 */
/** listAlbums のページ数上限。想定件数を大きく超えた場合の無限ループ防止 */
const MAX_LIST_ALBUMS_PAGES = 20;

export async function listAlbums(auth: OAuth2Client): Promise<RemoteAlbum[]> {
  const albums: RemoteAlbum[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_LIST_ALBUMS_PAGES; page++) {
    const params = new URLSearchParams({ pageSize: "50" });
    if (pageToken) params.set("pageToken", pageToken);

    const response = await photosRequest(auth, {
      label: "listAlbums",
      method: "GET",
      path: `/albums?${params.toString()}`,
    });
    const result = (await response.json()) as ListAlbumsResponse;
    albums.push(...(result.albums ?? []));
    pageToken = result.nextPageToken;
    if (!pageToken) break;
  }
  // 上限で打ち切った場合、呼び出し側には「全件同期できた」ように見えてしまうため痕跡を残す
  if (pageToken) {
    logger.warn("listAlbums: page limit reached, result is truncated", {
      pages: MAX_LIST_ALBUMS_PAGES,
      fetchedAlbums: albums.length,
    });
  }
  return albums;
}
