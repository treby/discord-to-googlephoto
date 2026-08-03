import { PermissionFlagsBits, type ChatInputCommandInteraction } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryStore } from "../../store/memoryStore.js";
import { emptySettings } from "../../store/types.js";

vi.mock("../../googlePhotos/uploader.js", () => ({
  createAlbum: vi.fn(),
}));

import { createAlbum } from "../../googlePhotos/uploader.js";
import { channelsCommand } from "./channels.js";
import { makeContext, replyText } from "./testSupport.js";

const createAlbumMock = vi.mocked(createAlbum);

const BOT_USER_ID = "bot-1";
const CHANNEL_ID = "111222333444555666";
const OTHER_CHANNEL_ID = "999888777666555444";

const REQUIRED = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AddReactions,
];

function fakeInteraction(options: {
  subcommand: string;
  channelId?: string;
  alias?: string | null;
  channelName?: string;
  grantedPermissions?: bigint[];
  channelMissing?: boolean;
  /** BotのGuildMemberがキャッシュに無い状況を再現する */
  botMemberUncached?: boolean;
}) {
  const editReply = vi.fn(async () => undefined);
  const granted = options.grantedPermissions ?? REQUIRED;
  const botMember = { id: BOT_USER_ID };
  const fetchMe = vi.fn(async () => botMember);
  const channel = {
    name: options.channelName ?? "photos",
    permissionsFor: vi.fn(() => ({
      has: (flag: bigint) => granted.includes(flag),
    })),
  };
  return {
    interaction: {
      channelId: options.channelId ?? CHANNEL_ID,
      client: { user: { id: BOT_USER_ID } },
      guild: {
        members: {
          me: options.botMemberUncached ? null : botMember,
          fetchMe,
        },
        channels: {
          fetch: vi.fn(async () =>
            options.channelMissing ? null : channel,
          ),
        },
      },
      options: {
        getSubcommand: () => options.subcommand,
        getString: () => options.alias ?? null,
      },
      editReply,
    } as unknown as ChatInputCommandInteraction,
    editReply,
    fetchMe,
    permissionsFor: channel.permissionsFor,
  };
}

describe("/channels", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("on", () => {
    it("識別子を指定すると既存アルバムに連携される", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "on",
        alias: "family",
      });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(store.get().channels).toEqual([
        { channelId: CHANNEL_ID, albumId: "album-1" },
      ]);
      expect(createAlbumMock).not.toHaveBeenCalled();
      expect(replyText(editReply)).toContain("family");
    });

    it("存在しない識別子を指定すると連携せずに案内を返す", async () => {
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({
        subcommand: "on",
        alias: "unknown",
      });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(store.get().channels).toEqual([]);
      expect(replyText(editReply)).toContain("/albums list");
    });

    it("識別子を省略するとチャンネル名でアルバムを新規作成する", async () => {
      createAlbumMock.mockResolvedValue({
        id: "new-album",
        title: "#photos",
        productUrl: "https://photos.google.com/album/new",
      });
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({
        subcommand: "on",
        channelName: "photos",
      });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(createAlbumMock).toHaveBeenCalledWith(expect.anything(), "#photos");
      expect(store.get().albums).toEqual([
        {
          id: "new-album",
          alias: "photos",
          title: "#photos",
          productUrl: "https://photos.google.com/album/new",
        },
      ]);
      expect(store.get().channels).toEqual([
        { channelId: CHANNEL_ID, albumId: "new-album" },
      ]);
      expect(replyText(editReply)).toContain("https://photos.google.com/album/new");
    });

    it("アルバム作成に失敗したらチャンネルを登録しない", async () => {
      createAlbumMock.mockRejectedValue(new Error("quota exceeded"));
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({ subcommand: "on" });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(store.get().channels).toEqual([]);
      expect(store.get().albums).toEqual([]);
      expect(replyText(editReply)).toContain("/auth status");
    });

    it("Botの権限が足りなければ登録せず不足権限を伝える", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "on",
        alias: "family",
        grantedPermissions: [PermissionFlagsBits.ViewChannel],
      });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(store.get().channels).toEqual([]);
      const text = replyText(editReply);
      expect(text).toContain("Read Message History");
      expect(text).toContain("Add Reactions");
      expect(text).not.toContain("View Channel");
    });

    it("BotのGuildMemberが未キャッシュならfetchして権限を判定する", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
      });
      const { interaction, fetchMe } = fakeInteraction({
        subcommand: "on",
        alias: "family",
        botMemberUncached: true,
      });

      await channelsCommand.execute(interaction, makeContext(store));

      // キャッシュに無くても「権限不足」と誤判定せず、登録できる
      expect(fetchMe).toHaveBeenCalledTimes(1);
      expect(store.get().channels).toEqual([
        { channelId: CHANNEL_ID, albumId: "album-1" },
      ]);
    });

    it("既にウォッチ中のチャンネルで識別子を指定すると連携先が差し替わる", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [
          { id: "album-1", alias: "first", title: "1つ目" },
          { id: "album-2", alias: "second", title: "2つ目" },
        ],
        channels: [{ channelId: CHANNEL_ID, albumId: "album-1" }],
      });
      const { interaction } = fakeInteraction({
        subcommand: "on",
        alias: "second",
      });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(store.get().channels).toEqual([
        { channelId: CHANNEL_ID, albumId: "album-2" },
      ]);
    });

    it("既にウォッチ中のチャンネルで識別子を省略すると現状維持で知らせる", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "first", title: "1つ目" }],
        channels: [{ channelId: CHANNEL_ID, albumId: "album-1" }],
      });
      const { interaction, editReply } = fakeInteraction({ subcommand: "on" });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(createAlbumMock).not.toHaveBeenCalled();
      expect(store.get().channels).toEqual([
        { channelId: CHANNEL_ID, albumId: "album-1" },
      ]);
      expect(replyText(editReply)).toContain("既にウォッチ中");
    });
  });

  describe("off", () => {
    it("ウォッチ中なら連携を解除する", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "first", title: "1つ目" }],
        channels: [
          { channelId: CHANNEL_ID, albumId: "album-1" },
          { channelId: OTHER_CHANNEL_ID, albumId: "album-1" },
        ],
      });
      const { interaction } = fakeInteraction({ subcommand: "off" });

      await channelsCommand.execute(interaction, makeContext(store));

      // 対象チャンネルだけが消え、アルバムは残る
      expect(store.get().channels).toEqual([
        { channelId: OTHER_CHANNEL_ID, albumId: "album-1" },
      ]);
      expect(store.get().albums).toHaveLength(1);
    });

    it("ウォッチ対象でなければ何も変更しない", async () => {
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({ subcommand: "off" });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(store.get().channels).toEqual([]);
      expect(replyText(editReply)).toContain("ウォッチ対象ではありません");
    });
  });

  describe("list", () => {
    it("登録が無ければ案内を返す", async () => {
      const store = createMemoryStore();
      const { interaction, editReply } = fakeInteraction({ subcommand: "list" });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(replyText(editReply)).toContain("/channels on");
    });

    it("チャンネルと連携先アルバムを表示する", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [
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

      await channelsCommand.execute(interaction, makeContext(store));

      // タイトルはURLへのハイパーリンクになり、識別子が後ろに付く
      expect(replyText(editReply)).toContain(
        `* <#${CHANNEL_ID}> → [家族](https://photos.google.com/album/family) (\`family\`)`,
      );
    });

    it("登録後に権限が失われたチャンネルには警告を出す", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
        channels: [{ channelId: CHANNEL_ID, albumId: "album-1" }],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "list",
        grantedPermissions: [],
      });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(replyText(editReply)).toContain("権限不足");
    });

    it("削除されたチャンネルには警告を出す", async () => {
      const store = createMemoryStore({
        ...emptySettings(),
        albums: [{ id: "album-1", alias: "family", title: "家族" }],
        channels: [{ channelId: CHANNEL_ID, albumId: "album-1" }],
      });
      const { interaction, editReply } = fakeInteraction({
        subcommand: "list",
        channelMissing: true,
      });

      await channelsCommand.execute(interaction, makeContext(store));

      expect(replyText(editReply)).toContain("見つかりません");
    });
  });
});
