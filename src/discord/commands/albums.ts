import {
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type APIEmbedField,
  type ChatInputCommandInteraction,
} from "discord.js";
import { NonRetryableError } from "../../googlePhotos/errors.js";
import {
  createAlbum,
  getAlbum,
  listAlbums,
  type RemoteAlbum,
} from "../../googlePhotos/uploader.js";
import {
  channelIdsForAlbum,
  deriveUniqueAlias,
  findAlbumByAlias,
  findAlbumById,
  normalizeAlias,
} from "../../store/queries.js";
import type { AlbumEntry, SettingsData } from "../../store/types.js";
import { logger } from "../../utils/logger.js";
import {
  buildFieldEmbeds,
  googleFailureMessage,
  respondAlbumAutocomplete,
} from "./shared.js";
import type { CommandContext, CommandModule } from "./types.js";

const data = new SlashCommandBuilder()
  .setName("albums")
  .setDescription("Google Photosのアルバムを管理する")
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((sub) =>
    sub.setName("list").setDescription("アルバムの一覧を表示する"),
  )
  .addSubcommand((sub) =>
    sub
      .setName("add")
      .setDescription("アルバムを新規作成する")
      .addStringOption((opt) =>
        opt
          .setName("title")
          .setDescription("Google Photos上でのアルバム名")
          .setRequired(true)
          .setMaxLength(500),
      )
      .addStringOption((opt) =>
        opt
          .setName("alias")
          .setDescription("コマンドで指定する識別子（省略時はタイトルから生成）")
          .setMaxLength(64),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("link")
      .setDescription("作成済みの既存アルバムをIDで登録する")
      .addStringOption((opt) =>
        opt
          .setName("id")
          .setDescription("Google PhotosのアルバムID（このアプリで作成したもの）")
          .setRequired(true)
          .setMaxLength(512),
      )
      .addStringOption((opt) =>
        opt
          .setName("alias")
          .setDescription("コマンドで指定する識別子（省略時はタイトルから生成）")
          .setMaxLength(64),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName("rename")
      .setDescription("アルバムの識別子を変更する")
      .addStringOption((opt) =>
        opt
          .setName("alias")
          .setDescription("変更するアルバムの識別子")
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addStringOption((opt) =>
        opt
          .setName("new_alias")
          .setDescription("新しい識別子")
          .setRequired(true)
          .setMaxLength(64),
      ),
  )
  .toJSON();

export const albumsCommand: CommandModule = {
  name: "albums",
  data,

  autocomplete: respondAlbumAutocomplete,

  async execute(interaction, ctx) {
    switch (interaction.options.getSubcommand()) {
      case "list":
        return handleList(interaction, ctx);
      case "add":
        return handleAdd(interaction, ctx);
      case "link":
        return handleLink(interaction, ctx);
      case "rename":
        return handleRename(interaction, ctx);
    }
  },
};

async function handleList(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  let remote: RemoteAlbum[];
  try {
    remote = await listAlbums(ctx.auth);
  } catch (error) {
    await interaction.editReply(describeListFailure(error));
    return;
  }

  await syncAlbums(ctx, remote);

  const data = ctx.store.get();
  if (data.albums.length === 0) {
    await interaction.editReply(
      "アルバムがありません。`/albums add` で作成してください。",
    );
    return;
  }

  const remoteIds = new Set(remote.map((album) => album.id));
  const fields = [...data.albums]
    .sort((a, b) => a.alias.localeCompare(b.alias, "ja"))
    .map((album) => formatAlbumField(data, album, remoteIds.has(album.id)));

  const { embeds, truncated } = buildFieldEmbeds(fields);
  await interaction.editReply({
    content:
      `**アルバム一覧 (${data.albums.length}件)**` +
      (truncated ? "\n…(件数が多いため以下省略)" : ""),
    embeds,
  });
}

/** アルバム1件をEmbedのフィールド（名前=タイトル、値=詳細）へ整形する */
function formatAlbumField(
  data: SettingsData,
  album: AlbumEntry,
  foundOnRemote: boolean,
): APIEmbedField {
  const channelIds = channelIdsForAlbum(data, album.id);
  const channels =
    channelIds.length > 0
      ? channelIds.map((id) => `<#${id}>`).join(", ")
      : "(なし)";
  const lines = [
    `alias: \`${album.alias}\``,
    `url: ${album.productUrl ?? "(なし)"}`,
    `channels: ${channels}`,
    `id: \`${album.id}\``,
  ];
  if (!foundOnRemote) {
    lines.push("⚠️ Google Photos側に見つかりません（削除された可能性）");
  }
  return { name: album.title, value: lines.join("\n") };
}

/**
 * API上の実態をストアへ反映する。
 *
 * - 既知のアルバム: タイトル / URL を最新化する
 * - 未知のアルバム: 別名を振って取り込む（ストアを失っても一覧から復旧できるようにする）
 *
 * API側に無いアルバムは、一時的な取得失敗と区別できないため自動削除しない。
 */
async function syncAlbums(
  ctx: CommandContext,
  remote: RemoteAlbum[],
): Promise<void> {
  await ctx.store.update((data) => {
    for (const item of remote) {
      const existing = findAlbumById(data, item.id);
      if (existing) {
        existing.title = item.title;
        existing.productUrl = item.productUrl;
      } else {
        data.albums.push({
          id: item.id,
          alias: deriveUniqueAlias(data, item.title),
          title: item.title,
          productUrl: item.productUrl,
        });
      }
    }
  });
}

function describeListFailure(error: unknown): string {
  if (error instanceof NonRetryableError && error.status === 403) {
    return (
      "アルバム一覧の取得権限がありません。\n" +
      "`photoslibrary.readonly.appcreateddata` スコープが必要です。" +
      "`/auth start` で再認可してください。"
    );
  }
  logger.error("Failed to list albums", { error });
  return googleFailureMessage("アルバム一覧の取得", error);
}

async function handleAdd(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  const title = interaction.options.getString("title", true).trim();
  const aliasInput = interaction.options.getString("alias");

  if (title.length === 0) {
    await interaction.editReply("アルバム名を指定してください。");
    return;
  }

  let alias: string;
  if (aliasInput) {
    alias = normalizeAlias(aliasInput);
    if (!alias) {
      await interaction.editReply(
        "識別子に使える文字がありません。英数字・ハイフン・日本語を使ってください。",
      );
      return;
    }
    if (findAlbumByAlias(ctx.store.get(), alias)) {
      await interaction.editReply(
        `識別子 \`${alias}\` は既に使われています。別の識別子を指定してください。`,
      );
      return;
    }
  } else {
    alias = deriveUniqueAlias(ctx.store.get(), title);
  }

  let created: RemoteAlbum;
  try {
    created = await createAlbum(ctx.auth, title);
  } catch (error) {
    logger.error("Failed to create album", { title, error });
    await interaction.editReply(googleFailureMessage("アルバムの作成", error));
    return;
  }

  const entry: AlbumEntry = {
    id: created.id,
    alias,
    title: created.title,
    productUrl: created.productUrl,
  };
  await ctx.store.update((data) => {
    data.albums.push(entry);
  });
  logger.info("Album created", { albumId: entry.id, alias: entry.alias });

  const { embeds } = buildFieldEmbeds([
    formatAlbumField(ctx.store.get(), entry, true),
  ]);
  await interaction.editReply({
    content: "アルバムを作成しました。",
    embeds,
  });
}

/**
 * 作成済みの既存アルバム（旧バージョンの create-album で作ったもの等）を
 * IDで登録する。APIの制約上、このアプリが作成したアルバムしか登録できない。
 */
async function handleLink(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  const albumId = interaction.options.getString("id", true).trim();
  const aliasInput = interaction.options.getString("alias");

  if (albumId.length === 0) {
    await interaction.editReply("アルバムIDを指定してください。");
    return;
  }

  const registered = findAlbumById(ctx.store.get(), albumId);
  if (registered) {
    await interaction.editReply(
      `このアルバムは既に \`${registered.alias}\` として登録されています。\n` +
        `連携するには対象チャンネルで \`/channels on alias:${registered.alias}\` を実行してください。`,
    );
    return;
  }

  // 別名の検証はAPI呼び出しの前に済ませ、無駄なリクエストを避ける
  let alias: string | undefined;
  if (aliasInput) {
    alias = normalizeAlias(aliasInput);
    if (!alias) {
      await interaction.editReply(
        "識別子に使える文字がありません。英数字・ハイフン・日本語を使ってください。",
      );
      return;
    }
    if (findAlbumByAlias(ctx.store.get(), alias)) {
      await interaction.editReply(
        `識別子 \`${alias}\` は既に使われています。別の識別子を指定してください。`,
      );
      return;
    }
  }

  let remote: RemoteAlbum;
  try {
    remote = await getAlbum(ctx.auth, albumId);
  } catch (error) {
    await interaction.editReply(describeLinkFailure(albumId, error));
    return;
  }

  const entry: AlbumEntry = {
    id: remote.id,
    alias: alias ?? deriveUniqueAlias(ctx.store.get(), remote.title),
    title: remote.title,
    productUrl: remote.productUrl,
  };
  await ctx.store.update((data) => {
    data.albums.push(entry);
  });
  logger.info("Album linked", { albumId: entry.id, alias: entry.alias });

  const { embeds } = buildFieldEmbeds([
    formatAlbumField(ctx.store.get(), entry, true),
  ]);
  await interaction.editReply({
    content: "既存のアルバムを登録しました。",
    embeds,
  });
}

async function handleRename(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  const aliasInput = interaction.options.getString("alias", true);
  const newAliasInput = interaction.options.getString("new_alias", true);

  const album = findAlbumByAlias(ctx.store.get(), aliasInput);
  if (!album) {
    await interaction.editReply(
      `アルバム識別子 \`${aliasInput}\` が見つかりません。` +
        "`/albums list` で確認してください。",
    );
    return;
  }

  const newAlias = normalizeAlias(newAliasInput);
  if (!newAlias) {
    await interaction.editReply(
      "識別子に使える文字がありません。英数字・ハイフン・日本語を使ってください。",
    );
    return;
  }
  if (newAlias === album.alias) {
    await interaction.editReply(`識別子は既に \`${newAlias}\` です。`);
    return;
  }
  if (findAlbumByAlias(ctx.store.get(), newAlias)) {
    await interaction.editReply(
      `識別子 \`${newAlias}\` は既に使われています。別の識別子を指定してください。`,
    );
    return;
  }

  // チャンネル連携はアルバムIDで参照しているため、識別子の変更で影響を受けない
  await ctx.store.update((data) => {
    const target = findAlbumById(data, album.id);
    if (target) target.alias = newAlias;
  });
  logger.info("Album alias renamed", {
    albumId: album.id,
    from: album.alias,
    to: newAlias,
  });

  await interaction.editReply(
    `識別子を \`${album.alias}\` から \`${newAlias}\` に変更しました。`,
  );
}

function describeLinkFailure(albumId: string, error: unknown): string {
  if (error instanceof NonRetryableError && error.status === 403) {
    return (
      "アルバム情報の取得権限がありません。\n" +
      "`photoslibrary.readonly.appcreateddata` スコープが必要です。" +
      "`/auth start` で再認可してください。"
    );
  }
  // このアプリ以外が作成したアルバムは、実在していても400/404で見えない
  if (
    error instanceof NonRetryableError &&
    (error.status === 400 || error.status === 404)
  ) {
    return (
      "アルバムが見つかりません。IDが正しいか確認してください。\n" +
      "APIの制約上、登録できるのは**このアプリ（同じGoogle Cloudプロジェクト）が作成したアルバム**のみです。" +
      "Google Photosアプリで手動作成したアルバムは登録できません。"
    );
  }
  logger.error("Failed to get album", { albumId, error });
  return googleFailureMessage("アルバム情報の取得", error);
}
