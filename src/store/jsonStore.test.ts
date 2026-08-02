import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createJsonStore, SETTINGS_FILE_NAME } from "./jsonStore.js";

/**
 * ファイルへの永続化そのものが責務なので、ここだけは一時ディレクトリの実ファイルを使う。
 * ネットワークI/Oは一切発生しない。
 */
describe("createJsonStore", () => {
  let dir: string;
  let filePath: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "d2gp-store-"));
    filePath = path.join(dir, SETTINGS_FILE_NAME);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("ファイルが無ければ空設定で開始する", async () => {
    const store = await createJsonStore(dir);

    expect(store.get()).toEqual({
      version: 1,
      google: { refreshToken: null },
      albums: [],
      channels: [],
    });
  });

  it("update した内容がファイルに書かれ、読み直せる", async () => {
    const store = await createJsonStore(dir);

    await store.update((data) => {
      data.google.refreshToken = "token-1";
      data.albums.push({ id: "album-1", alias: "first", title: "1つ目" });
      data.channels.push({ channelId: "111", albumId: "album-1" });
    });

    const reopened = await createJsonStore(dir);
    expect(reopened.get().google.refreshToken).toBe("token-1");
    expect(reopened.get().albums).toHaveLength(1);
    expect(reopened.get().channels[0].channelId).toBe("111");
  });

  it("連続したupdateがすべて永続化される", async () => {
    const store = await createJsonStore(dir);

    await Promise.all([
      store.update((data) => {
        data.albums.push({ id: "a", alias: "a", title: "A" });
      }),
      store.update((data) => {
        data.albums.push({ id: "b", alias: "b", title: "B" });
      }),
      store.update((data) => {
        data.albums.push({ id: "c", alias: "c", title: "C" });
      }),
    ]);

    const reopened = await createJsonStore(dir);
    expect(reopened.get().albums.map((a) => a.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("スキーマに反する変更は反映されず、元の状態が保たれる", async () => {
    const store = await createJsonStore(dir);
    await store.update((data) => {
      data.albums.push({ id: "album-1", alias: "first", title: "1つ目" });
    });

    await expect(
      store.update((data) => {
        // channelIdがsnowflakeでない
        data.channels.push({ channelId: "not-a-snowflake", albumId: "album-1" });
      }),
    ).rejects.toThrow();

    expect(store.get().channels).toEqual([]);
    expect(store.get().albums).toHaveLength(1);
  });

  it("JSONが壊れている場合、空設定で上書きせずに例外を投げる", async () => {
    await writeFile(filePath, "{ this is not json", "utf8");

    await expect(createJsonStore(dir)).rejects.toThrow(/壊れています/);
    // 壊れたファイルは復旧できるようそのまま残す
    expect(await readFile(filePath, "utf8")).toBe("{ this is not json");
  });

  it("スキーマに合わないファイルは例外になる", async () => {
    await writeFile(filePath, JSON.stringify({ version: 99 }), "utf8");

    await expect(createJsonStore(dir)).rejects.toThrow(/不正です/);
  });

  it("永続化に失敗したupdateはメモリにも残らない", async () => {
    const store = await createJsonStore(dir);
    // 一時ファイルのパスをディレクトリで塞いで writeFile を失敗させる
    await mkdir(`${filePath}.tmp`);

    await expect(
      store.update((data) => {
        data.albums.push({ id: "fails", alias: "fails", title: "失敗" });
      }),
    ).rejects.toThrow();

    // エラー応答と実際の状態が一致するよう、メモリ上の変更も巻き戻る
    expect(store.get().albums).toEqual([]);
  });

  it("書き込みに一度失敗しても、以降のupdateは永続化される", async () => {
    const store = await createJsonStore(dir);
    // 一時ファイルのパスをディレクトリで塞いで writeFile を失敗させる
    await mkdir(`${filePath}.tmp`);

    await expect(
      store.update((data) => {
        data.albums.push({ id: "fails", alias: "fails", title: "失敗" });
      }),
    ).rejects.toThrow();

    await rm(`${filePath}.tmp`, { recursive: true });

    await store.update((data) => {
      data.albums.push({ id: "ok", alias: "ok", title: "成功" });
    });

    // キューが拒否済みPromiseで固まっていないこと
    const reopened = await createJsonStore(dir);
    expect(reopened.get().albums.map((a) => a.id)).toContain("ok");
    // 失敗したupdateの変更は巻き戻っているため、以降の永続化にも含まれない
    expect(reopened.get().albums.map((a) => a.id)).not.toContain("fails");
  });

  it("update のミューテータには get() とは別のオブジェクトが渡る", async () => {
    const store = await createJsonStore(dir);
    const before = store.get();

    await store.update((draft) => {
      expect(draft).not.toBe(before);
      draft.albums.push({ id: "album-1", alias: "first", title: "1つ目" });
    });

    // 変更前に取得した参照は影響を受けない
    expect(before.albums).toEqual([]);
    expect(store.get().albums).toHaveLength(1);
  });
});
