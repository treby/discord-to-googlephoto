import {
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import type { CommandModule } from "./types.js";

const data = new SlashCommandBuilder()
  .setName("auth")
  .setDescription("Google Photosの認可を管理する")
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((sub) =>
    sub
      .setName("start")
      .setDescription("Googleアカウントの認可URLを発行する（再認可もこれ）"),
  )
  .addSubcommand((sub) =>
    sub.setName("status").setDescription("現在の認可状態を確認する"),
  )
  .toJSON();

export const authCommand: CommandModule = {
  name: "auth",
  data,

  async execute(interaction, ctx) {
    const sub = interaction.options.getSubcommand();

    if (sub === "start") {
      // 認可URLは実行者にだけ見せる（他人が先に認可を完了させられないようにする）
      const url = ctx.authService.start(interaction.user.id);
      await interaction.editReply(
        [
          "以下のURLを開いてGoogleアカウントで認可してください（10分間有効）。",
          "",
          url,
          "",
          "認可が完了すると即座に反映されます。Botの再起動は不要です。",
        ].join("\n"),
      );
      return;
    }

    if (sub === "status") {
      const status = await ctx.authService.status();
      if (!status.configured) {
        await interaction.editReply(
          "未認可です。`/auth start` で認可してください。",
        );
        return;
      }
      await interaction.editReply(
        status.valid
          ? "認可済みです。トークンの更新に成功しました。"
          : `認可が無効になっています（${status.error ?? "原因不明"}）。\n` +
              "`/auth start` で再認可してください。",
      );
    }
  },
};
