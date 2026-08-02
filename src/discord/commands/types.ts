import type {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from "discord.js";
import type { AuthService } from "../../auth/authService.js";
import type { Config } from "../../config.js";
import type { OAuth2Client } from "../../googlePhotos/client.js";
import type { SettingsStore } from "../../store/types.js";

/** 各コマンドハンドラが必要とする依存一式。テストではすべて差し替え可能 */
export interface CommandContext {
  config: Config;
  store: SettingsStore;
  /** 稼働中のGoogle OAuthクライアント（/auth 完了時に認証情報が差し替わる） */
  auth: OAuth2Client;
  authService: AuthService;
}

export interface CommandModule {
  name: string;
  data: RESTPostAPIChatInputApplicationCommandsJSONBody;
  execute(
    interaction: ChatInputCommandInteraction,
    ctx: CommandContext,
  ): Promise<void>;
  autocomplete?(
    interaction: AutocompleteInteraction,
    ctx: CommandContext,
  ): Promise<void>;
}
