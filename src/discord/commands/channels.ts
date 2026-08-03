import {
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type GuildBasedChannel,
} from "discord.js";
import {
  createAlbum,
  type RemoteAlbum,
} from "../../googlePhotos/uploader.js";
import {
  albumIdForChannel,
  deriveUniqueAlias,
  findAlbumByAlias,
  findAlbumById,
} from "../../store/queries.js";
import type { AlbumEntry } from "../../store/types.js";
import { logger } from "../../utils/logger.js";
import {
  googleFailureMessage,
  missingChannelPermissions,
  resolveBotMember,
  respondAlbumAutocomplete,
  truncateForDiscord,
} from "./shared.js";
import type { CommandContext, CommandModule } from "./types.js";

const ALIAS_OPTION = "alias";

const data = new SlashCommandBuilder()
  .setName("channels")
  .setDescription("メディアをウォッチするチャンネルを管理する")
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((sub) =>
    sub
      .setName("list")
      .setDescription("ウォッチ中のチャンネルと連携先アルバムを表示する"),
  )
  .addSubcommand((sub) =>
    sub
      .setName("on")
      .setDescription("このチャンネルのウォッチを開始する")
      .addStringOption((opt) =>
        opt
          .setName(ALIAS_OPTION)
          .setDescription("連携先アルバムの識別子（省略時はチャンネル名で新規作成）")
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((sub) =>
    sub.setName("off").setDescription("このチャンネルのウォッチを停止する"),
  )
  .toJSON();

export const channelsCommand: CommandModule = {
  name: "channels",
  data,

  autocomplete: respondAlbumAutocomplete,

  async execute(interaction, ctx) {
    switch (interaction.options.getSubcommand()) {
      case "list":
        return handleList(interaction, ctx);
      case "on":
        return handleOn(interaction, ctx);
      case "off":
        return handleOff(interaction, ctx);
    }
  },
};

async function handleList(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  const data = ctx.store.get();
  if (data.channels.length === 0) {
    await interaction.editReply(
      "ウォッチ中のチャンネルはありません。対象チャンネルで `/channels on` を実行してください。",
    );
    return;
  }

  const guild = interaction.guild;
  const botMember = guild ? await resolveBotMember(guild) : null;
  const lines = await Promise.all(
    data.channels.map(async (link) => {
      const album = findAlbumById(data, link.albumId);
      let albumLabel: string;
      if (album) {
        const title = album.productUrl
          ? `[${album.title}](${album.productUrl})`
          : album.title;
        albumLabel = `${title} (\`${album.alias}\`)`;
      } else {
        albumLabel = `⚠️ 不明なアルバム (${link.albumId})`;
      }

      // 登録後に権限が変わっているケースを検出する
      const channel = await guild?.channels
        .fetch(link.channelId)
        .catch(() => null);
      let warning = "";
      if (!channel) {
        warning = "\n  ⚠️ チャンネルが見つかりません（削除済み？）";
      } else if (botMember) {
        const missing = missingChannelPermissions(channel, botMember);
        if (missing.length > 0) {
          warning = `\n  ⚠️ 権限不足: ${missing.join(", ")}`;
        }
      }
      return `* <#${link.channelId}> → ${albumLabel}${warning}`;
    }),
  );

  await interaction.editReply(
    truncateForDiscord(
      `**ウォッチ中のチャンネル (${data.channels.length}件)**\n${lines.join("\n")}`,
    ),
  );
}

async function handleOn(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  const channelId = interaction.channelId;
  const guild = interaction.guild;
  const channel = await guild?.channels.fetch(channelId).catch(() => null);
  if (!guild || !channel) {
    await interaction.editReply("このチャンネルの情報を取得できませんでした。");
    return;
  }

  const missing = missingChannelPermissions(
    channel,
    await resolveBotMember(guild),
  );
  if (missing.length > 0) {
    await interaction.editReply(
      `Botにこのチャンネルの権限が足りないため有効化できません。\n` +
        `不足している権限: **${missing.join(", ")}**\n` +
        `チャンネル設定でBotに権限を付与してから再実行してください。`,
    );
    return;
  }

  const resolved = await resolveTargetAlbum(interaction, ctx, channel);
  if (!resolved) return;
  const { album, isNewAlbum } = resolved;

  // アルバム登録とチャンネル連携を1回の書き込みにまとめ、
  // 「アルバムだけ登録されて連携が無い」中途半端な状態を作らない
  await ctx.store.update((data) => {
    if (isNewAlbum) data.albums.push(album);
    const link = data.channels.find((c) => c.channelId === channelId);
    if (link) {
      link.albumId = album.id;
    } else {
      data.channels.push({ channelId, albumId: album.id });
    }
  });

  logger.info("Channel watch enabled", {
    channelId,
    albumId: album.id,
    albumAlias: album.alias,
  });

  await interaction.editReply(
    `このチャンネルのウォッチを開始しました。\n` +
      `連携先: **\`${album.alias}\`** (${album.title})` +
      (album.productUrl ? `\n${album.productUrl}` : ""),
  );
}

/** 連携先アルバムを決定する。応答済みで続行不要の場合はnullを返す */
async function resolveTargetAlbum(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
  channel: GuildBasedChannel,
): Promise<{ album: AlbumEntry; isNewAlbum: boolean } | null> {
  const channelId = interaction.channelId;
  const aliasInput = interaction.options.getString(ALIAS_OPTION);
  const current = albumIdForChannel(ctx.store.get(), channelId);

  if (aliasInput) {
    const found = findAlbumByAlias(ctx.store.get(), aliasInput);
    if (!found) {
      await interaction.editReply(
        `アルバム識別子 \`${aliasInput}\` が見つかりません。` +
          "`/albums list` で確認するか、`/albums add` で作成してください。",
      );
      return null;
    }
    return { album: found, isNewAlbum: false };
  }

  if (current) {
    // 既に有効なチャンネルでアルバム未指定なら、現状を変えずに知らせるだけにする
    const existing = findAlbumById(ctx.store.get(), current);
    await interaction.editReply(
      `このチャンネルは既にウォッチ中です（連携先: \`${existing?.alias ?? current}\`）。\n` +
        "連携先を変えるには `/channels on alias:<識別子>` を実行してください。",
    );
    return null;
  }

  // 未指定かつ未登録のときはチャンネル名でアルバムを新規作成する
  let created: RemoteAlbum;
  try {
    created = await createAlbum(ctx.auth, `#${channel.name}`);
  } catch (error) {
    logger.error("Failed to create album for channel", { channelId, error });
    await interaction.editReply(googleFailureMessage("アルバムの作成", error));
    return null;
  }
  return {
    album: {
      id: created.id,
      alias: deriveUniqueAlias(ctx.store.get(), channel.name),
      title: created.title,
      productUrl: created.productUrl,
    },
    isNewAlbum: true,
  };
}

async function handleOff(
  interaction: ChatInputCommandInteraction,
  ctx: CommandContext,
): Promise<void> {
  const channelId = interaction.channelId;
  if (!albumIdForChannel(ctx.store.get(), channelId)) {
    await interaction.editReply("このチャンネルはウォッチ対象ではありません。");
    return;
  }

  await ctx.store.update((data) => {
    data.channels = data.channels.filter((c) => c.channelId !== channelId);
  });
  logger.info("Channel watch disabled", { channelId });

  await interaction.editReply(
    "このチャンネルのウォッチを停止しました。\n" +
      "（Google Photos側のアルバムと既にアップロード済みのメディアはそのまま残ります）",
  );
}
