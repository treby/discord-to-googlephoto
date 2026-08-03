import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "../utils/logger.js";
import type { OAuth2Client } from "./client.js";
import { PHOTOS_API_BASE } from "./client.js";
import {
  createAlbum,
  createMediaItems,
  getAlbum,
  listAlbums,
  NonRetryableError,
  uploadBytes,
} from "./uploader.js";

const fakeAuth = {
  // getAccessToken() は credentials.refresh_token の有無を先に見るため、認可済みの状態を模す
  credentials: { refresh_token: "fake-refresh-token" },
  getAccessToken: async () => ({ token: "fake-token" }),
} as unknown as OAuth2Client;

function fakeResponse(options: {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<unknown>;
}): Response {
  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    text: options.text ?? (async () => ""),
    json: options.json ?? (async () => ({})),
  } as unknown as Response;
}

describe("uploader", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe("uploadBytes", () => {
    it("成功時: レスポンスボディのテキストがuploadTokenとして返る", async () => {
      fetchMock.mockResolvedValueOnce(
        fakeResponse({ text: async () => "upload-token-123" }),
      );

      const result = await uploadBytes(
        fakeAuth,
        Buffer.from("hello"),
        "image/jpeg",
      );

      expect(result).toBe("upload-token-123");
    });

    it("送信リクエストに必要なヘッダーが付いている", async () => {
      fetchMock.mockResolvedValueOnce(
        fakeResponse({ text: async () => "token" }),
      );

      await uploadBytes(fakeAuth, Buffer.from("hello"), "image/png");

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(`${PHOTOS_API_BASE}/uploads`);
      expect(init.headers["X-Goog-Upload-Protocol"]).toBe("raw");
      expect(init.headers["X-Goog-Upload-Content-Type"]).toBe("image/png");
      expect(init.headers["Authorization"]).toBe("Bearer fake-token");
      expect(Buffer.from(init.body)).toEqual(Buffer.from("hello"));
    });

    it("空ボディなら例外", async () => {
      fetchMock.mockResolvedValueOnce(fakeResponse({ text: async () => "" }));

      await expect(
        uploadBytes(fakeAuth, Buffer.from("hello"), "image/jpeg"),
      ).rejects.toThrowError(NonRetryableError);
    });
  });

  describe("リトライ制御 (photosPost経由)", () => {
    it("500系 → リトライされ、最大2回(計3試行)で成功すればその値が返る", async () => {
      vi.useFakeTimers();
      fetchMock
        .mockResolvedValueOnce(
          fakeResponse({ ok: false, status: 500, text: async () => "err1" }),
        )
        .mockResolvedValueOnce(
          fakeResponse({ ok: false, status: 500, text: async () => "err2" }),
        )
        .mockResolvedValueOnce(
          fakeResponse({ text: async () => "final-token" }),
        );

      const promise = uploadBytes(fakeAuth, Buffer.from("data"), "image/jpeg");
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(2000);

      await expect(promise).resolves.toBe("final-token");
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("3試行すべて500なら例外", async () => {
      vi.useFakeTimers();
      fetchMock.mockResolvedValue(
        fakeResponse({ ok: false, status: 500, text: async () => "err" }),
      );

      const promise = uploadBytes(fakeAuth, Buffer.from("data"), "image/jpeg");
      const assertion = expect(promise).rejects.toThrowError();
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(2000);
      await assertion;

      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("429 → リトライされる", async () => {
      vi.useFakeTimers();
      fetchMock
        .mockResolvedValueOnce(
          fakeResponse({ ok: false, status: 429, text: async () => "rate limited" }),
        )
        .mockResolvedValueOnce(
          fakeResponse({ text: async () => "final-token" }),
        );

      const promise = uploadBytes(fakeAuth, Buffer.from("data"), "image/jpeg");
      await vi.advanceTimersByTimeAsync(1000);

      await expect(promise).resolves.toBe("final-token");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("401 → リトライされず1回で即例外", async () => {
      fetchMock.mockResolvedValueOnce(
        fakeResponse({ ok: false, status: 401, text: async () => "unauthorized" }),
      );

      await expect(
        uploadBytes(fakeAuth, Buffer.from("data"), "image/jpeg"),
      ).rejects.toThrowError(NonRetryableError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("createMediaItems", () => {
    it("albumId と newMediaItems が正しいJSONで送られる", async () => {
      fetchMock.mockResolvedValueOnce(
        fakeResponse({ json: async () => ({ newMediaItemResults: [] }) }),
      );

      await createMediaItems(fakeAuth, "album-1", [
        { uploadToken: "tok-1", fileName: "a.jpg", description: "desc-1" },
      ]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(`${PHOTOS_API_BASE}/mediaItems:batchCreate`);
      const body = JSON.parse(init.body);
      expect(body.albumId).toBe("album-1");
      expect(body.newMediaItems).toEqual([
        {
          description: "desc-1",
          simpleMediaItem: { uploadToken: "tok-1", fileName: "a.jpg" },
        },
      ]);
    });

    it("newMediaItemResults に失敗ステータスが1件でもあれば例外", async () => {
      fetchMock.mockResolvedValueOnce(
        fakeResponse({
          json: async () => ({
            newMediaItemResults: [
              { uploadToken: "tok-1", status: { code: 0 } },
              {
                uploadToken: "tok-2",
                status: { code: 3, message: "invalid file" },
              },
            ],
          }),
        }),
      );

      await expect(
        createMediaItems(fakeAuth, "album-1", [
          { uploadToken: "tok-1", fileName: "a.jpg" },
          { uploadToken: "tok-2", fileName: "b.jpg" },
        ]),
      ).rejects.toThrowError(NonRetryableError);
    });

    it("全成功(status.code未設定 or 0)なら正常終了", async () => {
      fetchMock.mockResolvedValueOnce(
        fakeResponse({
          json: async () => ({
            newMediaItemResults: [
              { uploadToken: "tok-1" },
              { uploadToken: "tok-2", status: { code: 0 } },
            ],
          }),
        }),
      );

      await expect(
        createMediaItems(fakeAuth, "album-1", [
          { uploadToken: "tok-1", fileName: "a.jpg" },
          { uploadToken: "tok-2", fileName: "b.jpg" },
        ]),
      ).resolves.toBeUndefined();
    });

    it("itemsが空配列ならfetchを呼ばずに正常終了", async () => {
      await expect(
        createMediaItems(fakeAuth, "album-1", []),
      ).resolves.toBeUndefined();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("書き込みの直列化 (concurrent write request クォータ対策)", () => {
    it("複数の書き込みリクエストが同時に来ても1件ずつ順番にfetchされる", async () => {
      let resolveFirst!: (response: Response) => void;
      const firstResponse = new Promise<Response>((resolve) => {
        resolveFirst = resolve;
      });
      fetchMock
        .mockImplementationOnce(() => firstResponse)
        .mockResolvedValueOnce(fakeResponse({ text: async () => "token-2" }));

      const first = uploadBytes(fakeAuth, Buffer.from("a"), "image/jpeg");
      const second = uploadBytes(fakeAuth, Buffer.from("b"), "image/jpeg");

      // 1件目のfetchが呼ばれるまでマイクロタスクを流すが、まだ完了はしない
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      resolveFirst(fakeResponse({ text: async () => "token-1" }));

      await expect(first).resolves.toBe("token-1");
      await expect(second).resolves.toBe("token-2");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("listAlbums", () => {
    it("nextPageTokenが尽きるまでページを辿って全件返す", async () => {
      fetchMock
        .mockResolvedValueOnce(
          fakeResponse({
            json: async () => ({
              albums: [{ id: "album-1", title: "1つ目" }],
              nextPageToken: "page-2",
            }),
          }),
        )
        .mockResolvedValueOnce(
          fakeResponse({
            json: async () => ({ albums: [{ id: "album-2", title: "2つ目" }] }),
          }),
        );

      const result = await listAlbums(fakeAuth);

      expect(result.map((a) => a.id)).toEqual(["album-1", "album-2"]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      // 2ページ目のリクエストにpageTokenが引き継がれる
      const [secondUrl] = fetchMock.mock.calls[1];
      expect(String(secondUrl)).toContain("pageToken=page-2");
      // excludeNonAppCreatedData を付けると空アルバムが一覧から除外されるため指定しない
      const [firstUrl] = fetchMock.mock.calls[0];
      expect(String(firstUrl)).not.toContain("excludeNonAppCreatedData");
    });

    it("ページ上限に達したら打ち切り、警告ログを出す", async () => {
      const warnSpy = vi
        .spyOn(logger, "warn")
        .mockImplementation(() => undefined);
      let page = 0;
      fetchMock.mockImplementation(async () =>
        fakeResponse({
          json: async () => ({
            albums: [{ id: `album-${++page}`, title: `${page}件目` }],
            // 常に次ページがある = 上限まで辿っても取り切れない状況
            nextPageToken: `page-${page + 1}`,
          }),
        }),
      );

      const result = await listAlbums(fakeAuth);

      expect(fetchMock).toHaveBeenCalledTimes(20);
      expect(result).toHaveLength(20);
      expect(warnSpy).toHaveBeenCalledWith(
        "listAlbums: page limit reached, result is truncated",
        expect.objectContaining({ pages: 20, fetchedAlbums: 20 }),
      );
      warnSpy.mockRestore();
    });
  });

  describe("getAlbum", () => {
    it("IDをURLエンコードしてGETし、レスポンスのアルバム情報が返る", async () => {
      fetchMock.mockResolvedValueOnce(
        fakeResponse({
          json: async () => ({
            id: "album/with?special",
            title: "既存アルバム",
            productUrl: "https://photos.google.com/album/1",
          }),
        }),
      );

      const result = await getAlbum(fakeAuth, "album/with?special");

      expect(result).toEqual({
        id: "album/with?special",
        title: "既存アルバム",
        productUrl: "https://photos.google.com/album/1",
      });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(
        `${PHOTOS_API_BASE}/albums/${encodeURIComponent("album/with?special")}`,
      );
      expect(init.method).toBe("GET");
    });

    it("404 → リトライされず即例外", async () => {
      fetchMock.mockResolvedValueOnce(
        fakeResponse({ ok: false, status: 404, text: async () => "not found" }),
      );

      await expect(getAlbum(fakeAuth, "unknown-id")).rejects.toThrowError(
        NonRetryableError,
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("createAlbum", () => {
    it("タイトルがリクエストに含まれ、レスポンスのid/titleが返る", async () => {
      fetchMock.mockResolvedValueOnce(
        fakeResponse({
          json: async () => ({ id: "album-id-1", title: "My Album" }),
        }),
      );

      const result = await createAlbum(fakeAuth, "My Album");

      expect(result).toEqual({ id: "album-id-1", title: "My Album" });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(`${PHOTOS_API_BASE}/albums`);
      const body = JSON.parse(init.body);
      expect(body.album.title).toBe("My Album");
    });
  });
});
