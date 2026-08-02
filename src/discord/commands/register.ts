import { DiscordAPIError, REST, Routes, type Client } from "discord.js";
import { logger } from "../../utils/logger.js";
import { commandModules } from "./index.js";

/**
 * 1つのサーバーへスラッシュコマンドを登録する。
 *
 * ギルドコマンドは即時反映される（グローバルコマンドは最大1時間かかる）。
 * putは全置換なので、削除したコマンドもこれで消える。
 */
export async function registerGuildCommands(options: {
  token: string;
  applicationId: string;
  guildId: string;
}): Promise<void> {
  const rest = new REST({ version: "10" }).setToken(options.token);
  const body = commandModules.map((module) => module.data);

  await rest.put(
    Routes.applicationGuildCommands(options.applicationId, options.guildId),
    { body },
  );

  logger.info("Slash commands registered", {
    guildId: options.guildId,
    commands: commandModules.map((module) => module.name),
  });
}

/**
 * Botが参加している全サーバーへ登録する。
 *
 * アプリケーションIDも参加サーバーもログイン後のクライアントから分かるため、
 * 環境変数での指定は不要。1つのサーバーで失敗しても他は続行する。
 */
export async function registerCommandsForClient(
  client: Client<true>,
  token: string,
): Promise<void> {
  const applicationId = client.application.id;
  const guilds = [...client.guilds.cache.values()];

  if (guilds.length === 0) {
    logger.warn(
      "Bot is not in any guild. Invite it with the bot and applications.commands scopes.",
    );
    return;
  }

  for (const guild of guilds) {
    await registerGuildCommands({
      token,
      applicationId,
      guildId: guild.id,
    }).catch((error: unknown) => {
      logCommandRegistrationFailure(guild.id, error);
    });
  }
}

/**
 * 登録はログイン後に行うため、失敗してもプロセスは落ちない。
 * 気づきにくい失敗（スコープ不足）は原因と対処を明示してログに残す。
 */
export function logCommandRegistrationFailure(
  guildId: string,
  error: unknown,
): void {
  if (error instanceof DiscordAPIError && error.status === 403) {
    logger.error(
      "Failed to register slash commands: missing access. " +
        "Re-invite the bot with the applications.commands scope.",
      { guildId, error },
    );
    return;
  }
  logger.error("Failed to register slash commands", { guildId, error });
}
