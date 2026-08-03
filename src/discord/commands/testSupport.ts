import type { APIEmbed } from "discord.js";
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

/** editReply に渡された内容を、Embedのフィールドも含めて1つの文字列にまとめる */
export const replyText = (editReply: ReturnType<typeof vi.fn>): string => {
  const arg = editReply.mock.calls[0][0] as
    | string
    | { content?: string; embeds?: APIEmbed[] };
  if (typeof arg === "string") return arg;
  const parts = [arg.content ?? ""];
  for (const embed of arg.embeds ?? []) {
    for (const field of embed.fields ?? []) {
      parts.push(field.name, field.value);
    }
  }
  return parts.join("\n");
};
