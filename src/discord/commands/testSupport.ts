import { vi } from "vitest";
import type { AuthService } from "../../auth/authService.js";
import type { Config } from "../../config.js";
import type { OAuth2Client } from "../../googlePhotos/client.js";
import type { SettingsStore } from "../../store/types.js";
import type { CommandContext } from "./types.js";

/** テスト用のCommandContextを組み立てる */
export function makeContext(store: SettingsStore): CommandContext {
  return {
    config: {} as Config,
    store,
    auth: {} as OAuth2Client,
    authService: {} as AuthService,
  };
}

/** editReply に渡された文字列 */
export const replyText = (editReply: ReturnType<typeof vi.fn>): string =>
  String(editReply.mock.calls[0][0]);
