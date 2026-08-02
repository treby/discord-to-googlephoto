import { Client, Events, GatewayIntentBits } from "discord.js";
import { createAuthService } from "./auth/authService.js";
import { loadConfig } from "./config.js";
import { createAuthNotifier } from "./discord/authNotifier.js";
import { createInteractionHandler } from "./discord/commands/index.js";
import {
  logCommandRegistrationFailure,
  registerCommandsForClient,
  registerGuildCommands,
} from "./discord/commands/register.js";
import { createMessageListener } from "./discord/listener.js";
import { createOAuth2Client } from "./googlePhotos/client.js";
import { createHttpServer } from "./http/server.js";
import { createJsonStore } from "./store/jsonStore.js";
import { logger } from "./utils/logger.js";

async function main() {
  const config = loadConfig();

  const store = await createJsonStore(config.dataDir);
  const settings = store.get();
  // 設定を失っても無言でウォッチが止まるだけなので、起動時に必ず現況を出す
  logger.info("Settings loaded", {
    dataDir: config.dataDir,
    authorized: settings.google.refreshToken !== null,
    albums: settings.albums.length,
    channels: settings.channels.length,
  });
  if (settings.channels.length === 0) {
    logger.warn(
      "No channels are being watched. Run /channels on in a target channel.",
    );
  }

  const googleAuth = createOAuth2Client({
    clientId: config.google.clientId,
    clientSecret: config.google.clientSecret,
    refreshToken: settings.google.refreshToken ?? undefined,
  });

  const authService = createAuthService({
    config,
    store,
    liveClient: googleAuth,
  });

  const httpServer = createHttpServer(authService);
  await new Promise<void>((resolve, reject) => {
    // listen成功後もerrorリスナーが必要。無いとその時点で例外がプロセスを落とす
    const onStartupError = (error: Error) => reject(error);
    httpServer.once("error", onStartupError);
    httpServer.listen(config.http.port, () => {
      httpServer.off("error", onStartupError);
      httpServer.on("error", (error) => {
        logger.error("HTTP server error", { error });
      });
      logger.info("HTTP server listening", {
        port: config.http.port,
        publicBaseUrl: config.http.publicBaseUrl,
      });
      resolve();
    });
  });

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMessageReactions,
    ],
  });

  client.once(Events.ClientReady, (readyClient) => {
    logger.info("Discord bot is ready", { user: readyClient.user.tag });
    // アプリケーションIDと参加サーバーはここで初めて確定する
    void registerCommandsForClient(readyClient, config.discord.botToken);
  });

  // 起動後に新しいサーバーへ招待された場合も、その場でコマンドを登録する
  client.on(Events.GuildCreate, (guild) => {
    logger.info("Joined a guild", { guildId: guild.id, name: guild.name });
    void registerGuildCommands({
      token: config.discord.botToken,
      applicationId: guild.client.application.id,
      guildId: guild.id,
    }).catch((error: unknown) => {
      logCommandRegistrationFailure(guild.id, error);
    });
  });

  client.on(
    Events.MessageCreate,
    createMessageListener({
      auth: googleAuth,
      store,
      successEmoji: config.discord.successEmoji,
      errorEmoji: config.discord.errorEmoji,
      authNotifier: createAuthNotifier(),
    }),
  );

  client.on(
    Events.InteractionCreate,
    createInteractionHandler({ config, store, auth: googleAuth, authService }),
  );

  client.on(Events.Error, (error) => {
    logger.error("Discord client error", { error });
  });

  process.on("unhandledRejection", (reason) => {
    logger.error("Unhandled promise rejection", { error: reason });
  });

  // Railwayはデプロイ時にSIGTERMを送る。gateway接続とHTTPサーバを明示的に閉じる
  const shutdown = (signal: string) => {
    logger.info("Shutting down", { signal });
    httpServer.close();
    void client.destroy();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  await client.login(config.discord.botToken);
}

main().catch((error) => {
  logger.error("Fatal error during startup", { error });
  process.exit(1);
});
