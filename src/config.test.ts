import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

/**
 * loadConfig は環境変数オブジェクトを引数で受け取れるので、
 * process.env / .env に一切依存せずに検証できる。
 */
const VALID_ENV = {
  DISCORD_BOT_TOKEN: "test-bot-token",
  GOOGLE_CLIENT_ID: "test-client-id",
  GOOGLE_CLIENT_SECRET: "test-client-secret",
  PUBLIC_BASE_URL: "https://example.up.railway.app",
  DATA_DIR: "/data",
} as const;

function env(overrides: Record<string, string | undefined> = {}) {
  return { ...VALID_ENV, ...overrides } as NodeJS.ProcessEnv;
}

describe("loadConfig", () => {
  it("必須環境変数がすべて揃っていれば構造化した設定を返す", () => {
    const config = loadConfig(env());

    expect(config.discord.botToken).toBe(VALID_ENV.DISCORD_BOT_TOKEN);
    expect(config.google.clientId).toBe(VALID_ENV.GOOGLE_CLIENT_ID);
    expect(config.google.clientSecret).toBe(VALID_ENV.GOOGLE_CLIENT_SECRET);
    expect(config.dataDir).toBe("/data");
  });

  it("必須変数が欠けている場合、欠けたキー名を含むエラーメッセージで例外になる", () => {
    expect(() => loadConfig(env({ DISCORD_BOT_TOKEN: undefined }))).toThrowError(
      /DISCORD_BOT_TOKEN/,
    );
  });

  it("絵文字未設定時にデフォルトが入る", () => {
    const config = loadConfig(env());

    expect(config.discord.successEmoji).toBe("✅");
    expect(config.discord.errorEmoji).toBe("❌");
  });

  it("DATA_DIR 未設定時は RAILWAY_VOLUME_MOUNT_PATH にフォールバックする", () => {
    const config = loadConfig(
      env({ DATA_DIR: undefined, RAILWAY_VOLUME_MOUNT_PATH: "/mnt/volume" }),
    );

    expect(config.dataDir).toBe("/mnt/volume");
  });

  it("DATA_DIR も RAILWAY_VOLUME_MOUNT_PATH も無ければ、ボリュームに言及して失敗する", () => {
    expect(() => loadConfig(env({ DATA_DIR: undefined }))).toThrowError(
      /RAILWAY_VOLUME_MOUNT_PATH/,
    );
  });

  it("PUBLIC_BASE_URL 未設定時は RAILWAY_PUBLIC_DOMAIN から組み立てる", () => {
    const config = loadConfig(
      env({ PUBLIC_BASE_URL: undefined, RAILWAY_PUBLIC_DOMAIN: "bot.up.railway.app" }),
    );

    expect(config.http.publicBaseUrl).toBe("https://bot.up.railway.app");
  });

  it("PUBLIC_BASE_URL の末尾スラッシュは除去される", () => {
    const config = loadConfig(env({ PUBLIC_BASE_URL: "https://example.com/" }));

    expect(config.http.publicBaseUrl).toBe("https://example.com");
  });

  it("PUBLIC_BASE_URL がURL形式でなければ例外になる", () => {
    expect(() => loadConfig(env({ PUBLIC_BASE_URL: "example.com" }))).toThrowError(
      /PUBLIC_BASE_URL/,
    );
  });

  it("PORT 未設定時は3000、指定時は数値に変換される", () => {
    expect(loadConfig(env()).http.port).toBe(3000);
    expect(loadConfig(env({ PORT: "8080" })).http.port).toBe(8080);
  });


});
