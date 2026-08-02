import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  // アプリケーションIDと参加サーバーはログイン後にクライアントから取得できるため、
  // ここで持つのはトークンだけでよい
  DISCORD_BOT_TOKEN: z.string().min(1, "DISCORD_BOT_TOKEN is required"),
  DISCORD_SUCCESS_EMOJI: z.string().min(1).default("✅"),
  DISCORD_ERROR_EMOJI: z.string().min(1).default("❌"),

  GOOGLE_CLIENT_ID: z.string().min(1, "GOOGLE_CLIENT_ID is required"),
  GOOGLE_CLIENT_SECRET: z.string().min(1, "GOOGLE_CLIENT_SECRET is required"),

  PORT: z.coerce.number().int().positive().default(3000),
  PUBLIC_BASE_URL: z
    .string()
    .url("PUBLIC_BASE_URL must be an absolute URL (例: https://xxx.up.railway.app)"),
  DATA_DIR: z
    .string({
      required_error:
        "DATA_DIR (または RAILWAY_VOLUME_MOUNT_PATH) is required. " +
        "Railwayではサービスにボリュームをマウントしてください",
    })
    .min(1, "DATA_DIR (または RAILWAY_VOLUME_MOUNT_PATH) must not be empty"),
});

export interface Config {
  discord: {
    botToken: string;
    successEmoji: string;
    errorEmoji: string;
  };
  google: {
    clientId: string;
    clientSecret: string;
  };
  http: {
    port: number;
    publicBaseUrl: string;
  };
  dataDir: string;
}

/**
 * Railwayが自動で供給する変数を、アプリ固有の変数名にフォールバックさせる。
 * これによりRailway上では DATA_DIR / PUBLIC_BASE_URL の手動設定が不要になる。
 */
function resolveRawEnv(env: NodeJS.ProcessEnv): Record<string, unknown> {
  const railwayDomain = env.RAILWAY_PUBLIC_DOMAIN;
  return {
    ...env,
    DATA_DIR: env.DATA_DIR ?? env.RAILWAY_VOLUME_MOUNT_PATH,
    PUBLIC_BASE_URL:
      env.PUBLIC_BASE_URL ??
      (railwayDomain ? `https://${railwayDomain}` : undefined),
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(resolveRawEnv(env));
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`環境変数の設定が不正です。.env を確認してください:\n${issues}`);
  }
  const e = result.data;
  return {
    discord: {
      botToken: e.DISCORD_BOT_TOKEN,
      successEmoji: e.DISCORD_SUCCESS_EMOJI,
      errorEmoji: e.DISCORD_ERROR_EMOJI,
    },
    google: {
      clientId: e.GOOGLE_CLIENT_ID,
      clientSecret: e.GOOGLE_CLIENT_SECRET,
    },
    http: {
      port: e.PORT,
      publicBaseUrl: e.PUBLIC_BASE_URL.replace(/\/+$/, ""),
    },
    dataDir: e.DATA_DIR,
  };
}
