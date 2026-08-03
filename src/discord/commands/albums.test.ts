import type { ChatInputCommandInteraction } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NonRetryableError } from "../../googlePhotos/errors.js";
import { createMemoryStore } from "../../store/memoryStore.js";
import { emptySettings } from "../../store/types.js";

vi.mock("../../googlePhotos/uploader.js", () => ({
  createAlbum: vi.fn(),
  getAlbum: vi.fn(),
  listAlbums: vi.fn(),
}));

import { createAlbum, getAlbum, listAlbums } from "../../googlePhotos/uploader.js";
import { albumsCommand } from "./albums.js";
import { makeContext, replyText } from "./testSupport.js";

const createAlbumMock = vi.mocked(createAlbum);
const getAlbumMock = vi.mocked(getAlbum);
const listAlbumsMock = vi.mocked(listAlbums);

const CHANNEL_ID = "111222333444555666";

function fakeInteraction(options: {
  subcommand: string;
  channelId?: string;
  /** getString で返すオプション値（title / alias） */
  strings?: Record<string, string | null>;
}) {
  const editReply = vi.fn(async () => undefined);
  return {
    interaction: {
      channelId: options.channelId ?? CHANNEL_ID,
      options: {
        getSubcommand: () => options.subcommand,
        getString: (name: string) => options.strings?.[name] ?? null,
      },
      editReply,
    } as unknown as ChatInputCommandInteraction,
    editReply,
  };
}

describe("/albums", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("list", () => {
    it("既知のアルバムはAPI側のタイトル・URLで更新される", async () => {
      listAlbumsMock.mockResolvedValue([
        {
          id: "album-1",
          title: "新タイトル",
          productUrl: "https://photos.google.com/album/renewed",
        },
      ]);
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "旧タイトル" }],
      });
      const { interaction, editReply } = fakeInteraction({ subcommand: "list" });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums).toEqual([
        {
          id: "album-1",
          alias: "family",
          title: "新タイトル",
          productUrl: "https://photos.google.com/album/renewed",
        },
      ]);
      const text = replyText(editReply);
      expect(text).toContain("新タイトル");
      expect(text).toContain("https://photos.google.com/album/renewed");
    });

    it("未知のアルバムは別名を振って取り込まれ、重複時は連番になる", async () => {
      listAlbumsMock.mockResolvedValue([
        // 正規化するとどちらも "family" になる → 2件目は family-2
        { id: "album-2", title: "Family" },
        { id: "album-3", title: "family" },
      ]);
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction } = fakeInteraction({ subcommand: "list" });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums.map((a) => ({ id: a.id, alias: a.alias }))).toEqual([
        { id: "album-1", alias: "family" },
        { id: "album-2", alias: "family-2" },
        { id: "album-3", alias: "family-3" },
      ]);
    });

    it("ストアにあるがAPI側に無いアルバムは削除されず警告が付く", async () => {
      listAlbumsMock.mockResolvedValue([]);
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction, editReply } = fakeInteraction({ subcommand: "list" });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums).toHaveLength(1);
      expect(replyText(editReply)).toContain("見つかりません");
    });

    it("403ならスコープ不足の案内を返し、ストアを変更しない", async () => {
      listAlbumsMock.mockRejectedValue(
        new NonRetryableError("listAlbums: HTTP 403 forbidden", 403),
      );
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction, editReply } = fakeInteraction({ subcommand: "list" });

      await albumsCommand.execute(interaction, makeContext(store));

      const text = replyText(editReply);
      expect(text).toContain("photoslibrary.readonly.appcreateddata");
      expect(text).toContain("/auth start");
      expect(store.get().albums).toEqual([
        { id: "album-1", alias: "family", title: "家族" },
      ]);
    });

    it("アルバムが1件も無ければ作成を案内する", async () => {
      listAlbumsMock.mockResolvedValue([]);
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({ subcommand: "list" });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(replyText(editReply)).toContain("/albums add");
    });

    it("alias昇順で並び、タイトルを見出しにalias・url・連携チャンネル・idが表示される", async () => {
      listAlbumsMock.mockResolvedValue([]);
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [
          {
            id: "album-2",
            alias: "trip",
            title: "旅行",
            productUrl: "https://photos.google.com/album/trip",
          },
          {
            id: "album-1",
            alias: "family",
            title: "家族",
            productUrl: "https://photos.google.com/album/family",
          },
        ],
        channels: [{ channelId: CHANNEL_ID, albumId: "album-1" }],
      });
      const { interaction, editReply } = fakeInteraction({ subcommand: "list" });

      await albumsCommand.execute(interaction, makeContext(store));

      const text = replyText(editReply);
      expect(text).toContain("アルバム一覧 (2件)");
      expect(text).toContain("家族");
      expect(text).toContain("alias: `family`");
      expect(text).toContain("url: https://photos.google.com/album/family");
      // 連携中のチャンネルはメンションで、未連携は (なし) で表示される
      expect(text).toContain(`channels: <#${CHANNEL_ID}>`);
      expect(text).toContain("channels: (なし)");
      expect(text).toContain("id: `album-1`");
      // ストア上の並び（trip → family）に関わらず、表示はalias昇順になる
      expect(text.indexOf("`family`")).toBeLessThan(text.indexOf("`trip`"));
    });
  });

  describe("add", () => {
    it("タイトルからアルバムを新規作成してストアへ登録する", async () => {
      createAlbumMock.mockResolvedValue({
        id: "new-album",
        title: "旅行",
        productUrl: "https://photos.google.com/album/new",
      });
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({
        subcommand: "add",
        strings: { title: "旅行" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(createAlbumMock).toHaveBeenCalledWith(expect.anything(), "旅行");
      expect(store.get().albums).toEqual([
        {
          id: "new-album",
          alias: "旅行",
          title: "旅行",
          productUrl: "https://photos.google.com/album/new",
        },
      ]);
      const text = replyText(editReply);
      expect(text).toContain("アルバムを作成しました");
      expect(text).toContain("旅行");
      expect(text).toContain("alias: `旅行`");
      expect(text).toContain("url: https://photos.google.com/album/new");
      expect(text).toContain("channels: (なし)");
      expect(text).toContain("id: `new-album`");
    });

    it("alias指定は正規化して使われる", async () => {
      createAlbumMock.mockResolvedValue({ id: "new-album", title: "Trip" });
      const store = createMemoryStore();
      const { interaction } = fakeInteraction({
        subcommand: "add",
        strings: { title: "Trip", alias: "My Trip" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums[0].alias).toBe("my-trip");
    });

    it("aliasが既存と重複したら作成せずに拒否する", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "add",
        strings: { title: "新しい家族", alias: "Family" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(createAlbumMock).not.toHaveBeenCalled();
      expect(store.get().albums).toHaveLength(1);
      expect(replyText(editReply)).toContain("既に使われています");
    });

    it("createAlbumが失敗したらストアを変更しない", async () => {
      createAlbumMock.mockRejectedValue(new Error("quota exceeded"));
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({
        subcommand: "add",
        strings: { title: "旅行" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums).toEqual([]);
      expect(replyText(editReply)).toContain("/auth status");
    });
  });

  describe("link", () => {
    it("IDでアルバム情報を取得してストアへ登録し、Embedで表示する", async () => {
      getAlbumMock.mockResolvedValue({
        id: "existing-album",
        title: "思い出",
        productUrl: "https://photos.google.com/album/existing",
      });
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({
        subcommand: "link",
        strings: { id: "existing-album" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(getAlbumMock).toHaveBeenCalledWith(
        expect.anything(),
        "existing-album",
      );
      expect(store.get().albums).toEqual([
        {
          id: "existing-album",
          alias: "思い出",
          title: "思い出",
          productUrl: "https://photos.google.com/album/existing",
        },
      ]);
      const text = replyText(editReply);
      expect(text).toContain("既存のアルバムを登録しました");
      expect(text).toContain("思い出");
      expect(text).toContain("alias: `思い出`");
      expect(text).toContain("url: https://photos.google.com/album/existing");
      expect(text).toContain("channels: (なし)");
      expect(text).toContain("id: `existing-album`");
    });

    it("alias指定は正規化して使われる", async () => {
      getAlbumMock.mockResolvedValue({ id: "existing-album", title: "Trip" });
      const store = createMemoryStore();
      const { interaction } = fakeInteraction({
        subcommand: "link",
        strings: { id: "existing-album", alias: "Old Trip" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums[0].alias).toBe("old-trip");
    });

    it("登録済みのIDならAPIを呼ばず既存の識別子を案内する", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "link",
        strings: { id: "album-1" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(getAlbumMock).not.toHaveBeenCalled();
      expect(store.get().albums).toHaveLength(1);
      expect(replyText(editReply)).toContain("family");
    });

    it("aliasが既存と重複したらAPIを呼ばずに拒否する", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "link",
        strings: { id: "existing-album", alias: "Family" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(getAlbumMock).not.toHaveBeenCalled();
      expect(store.get().albums).toHaveLength(1);
      expect(replyText(editReply)).toContain("既に使われています");
    });

    it("404なら「このアプリで作成したアルバムのみ」の説明を返し、ストアを変更しない", async () => {
      getAlbumMock.mockRejectedValue(
        new NonRetryableError("getAlbum: HTTP 404 not found", 404),
      );
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({
        subcommand: "link",
        strings: { id: "someone-elses-album" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums).toEqual([]);
      const text = replyText(editReply);
      expect(text).toContain("見つかりません");
      expect(text).toContain("このアプリ");
    });

    it("403ならスコープ不足の案内を返す", async () => {
      getAlbumMock.mockRejectedValue(
        new NonRetryableError("getAlbum: HTTP 403 forbidden", 403),
      );
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({
        subcommand: "link",
        strings: { id: "existing-album" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      const text = replyText(editReply);
      expect(text).toContain("photoslibrary.readonly.appcreateddata");
      expect(text).toContain("/auth start");
    });
  });

  describe("rename", () => {
    it("識別子を変更する（新しい識別子は正規化され、チャンネル連携は影響を受けない）", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
        channels: [{ channelId: CHANNEL_ID, albumId: "album-1" }],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "rename",
        strings: { alias: "family", new_alias: "My Family" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums[0].alias).toBe("my-family");
      expect(store.get().channels).toEqual([
        { channelId: CHANNEL_ID, albumId: "album-1" },
      ]);
      const text = replyText(editReply);
      expect(text).toContain("family");
      expect(text).toContain("my-family");
    });

    it("存在しない識別子なら何も変更せず案内を返す", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "rename",
        strings: { alias: "unknown", new_alias: "new-name" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums[0].alias).toBe("family");
      expect(replyText(editReply)).toContain("見つかりません");
    });

    it("新しい識別子が別のアルバムと重複したら拒否する", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [
          { id: "album-1", alias: "family", title: "家族" },
          { id: "album-2", alias: "trip", title: "旅行" },
        ],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "rename",
        strings: { alias: "family", new_alias: "Trip" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums.map((a) => a.alias)).toEqual([
        "family",
        "trip",
      ]);
      expect(replyText(editReply)).toContain("既に使われています");
    });

    it("変更前後で同じ識別子ならその旨を伝える", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "rename",
        strings: { alias: "family", new_alias: "Family" },
      });

      await albumsCommand.execute(interaction, makeContext(store));

      expect(store.get().albums[0].alias).toBe("family");
      expect(replyText(editReply)).toContain("既に");
    });
  });
});
