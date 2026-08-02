import { MessageFlags, type Interaction } from "discord.js";
import { logger } from "../../utils/logger.js";
import { albumsCommand } from "./albums.js";
import { authCommand } from "./auth.js";
import { channelsCommand } from "./channels.js";
import type { CommandContext, CommandModule } from "./types.js";

export const commandModules: CommandModule[] = [
  authCommand,
  channelsCommand,
  albumsCommand,
];

const byName = new Map(commandModules.map((module) => [module.name, module]));

/**
 * interactionCreate ハンドラを生成する。
 *
 * 応答はすべてephemeral（実行者にのみ表示）。設定値や認可URLが
 * チャンネルの全員に見えないようにするため。
 */
export function createInteractionHandler(ctx: CommandContext) {
  return async (interaction: Interaction): Promise<void> => {
    if (interaction.isAutocomplete()) {
      const module = byName.get(interaction.commandName);
      if (!module?.autocomplete) return;
      try {
        await module.autocomplete(interaction, ctx);
      } catch (error) {
        logger.error("Autocomplete failed", {
          command: interaction.commandName,
          error,
        });
      }
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    const module = byName.get(interaction.commandName);
    if (!module) {
      logger.warn("Received unknown command", {
        command: interaction.commandName,
      });
      return;
    }

    // Google APIを叩くサブコマンドは3秒以内に応答できないため、先にdeferしておく
    try {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    } catch (error) {
      logger.error("Failed to defer reply", {
        command: interaction.commandName,
        error,
      });
      return;
    }

    try {
      await module.execute(interaction, ctx);
    } catch (error) {
      logger.error("Command execution failed", {
        command: interaction.commandName,
        subcommand: interaction.options.getSubcommand(false),
        userId: interaction.user.id,
        error,
      });
      await interaction
        .editReply(
          "コマンドの実行中にエラーが発生しました。ログを確認してください。",
        )
        .catch(() => undefined);
    }
  };
}
