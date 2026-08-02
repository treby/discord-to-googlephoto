import { Client, Events, GatewayIntentBits } from "discord.js";
import { loadConfig } from "./config.js";
import { createAuthNotifier } from "./discord/authNotifier.js";
import { createMessageListener } from "./discord/listener.js";
import { createOAuth2Client } from "./googlePhotos/client.js";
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

  client.on(Events.Error, (error) => {
    logger.error("Discord client error", { error });
  });

  process.on("unhandledRejection", (reason) => {
    logger.error("Unhandled promise rejection", { error: reason });
  });

  await client.login(config.discord.botToken);
}

main().catch((error) => {
  logger.error("Fatal error during startup", { error });
  process.exit(1);
});
