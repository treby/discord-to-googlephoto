import { randomUUID } from "node:crypto";
import type { Config } from "../config.js";
import {
  buildAuthUrl,
  createOAuth2Client,
  getAccessToken,
  type OAuth2Client,
} from "../googlePhotos/client.js";
import { GoogleAuthExpiredError } from "../googlePhotos/errors.js";
import type { SettingsStore } from "../store/types.js";
import { logger } from "../utils/logger.js";

export const OAUTH_CALLBACK_PATH = "/oauth2/callback";

/** 認可URLを発行してからコールバックが返ってくるまでの猶予 */
const STATE_TTL_MS = 10 * 60 * 1000;

interface PendingAuth {
  discordUserId: string;
  expiresAt: number;
}

export interface AuthStatus {
  configured: boolean;
  valid: boolean;
  error?: string;
}

export interface AuthService {
  /** 認可URLを発行する。stateはワンタイムでTTL付き */
  start(discordUserId: string): string;
  /** コールバックの認可コードを refresh token に交換して保存する */
  complete(code: string, state: string): Promise<{ discordUserId: string }>;
  /** 現在の認可状態を返す（実際にトークン更新を試す） */
  status(): Promise<AuthStatus>;
}

/**
 * Google OAuthの認可フローをDiscord上で完結させるためのサービス。
 *
 * localhostループバック方式はPaaS上では成立しない（ユーザーのブラウザから見た
 * localhostはコンテナではない）ため、公開URLでコールバックを受ける方式にしている。
 * stateはプロセスのメモリにのみ置く。再起動で失われるが、その場合は
 * /auth start をやり直せばよいだけなので永続化しない。
 */
export function createAuthService(options: {
  config: Config;
  store: SettingsStore;
  /** 認可成功時に新しいrefresh tokenを反映する、稼働中のクライアント */
  liveClient: OAuth2Client;
}): AuthService {
  const { config, store, liveClient } = options;
  const redirectUri = `${config.http.publicBaseUrl}${OAUTH_CALLBACK_PATH}`;
  const pending = new Map<string, PendingAuth>();

  const purgeExpired = (now: number) => {
    for (const [key, value] of pending) {
      if (value.expiresAt <= now) pending.delete(key);
    }
  };

  const newExchangeClient = () =>
    createOAuth2Client({
      clientId: config.google.clientId,
      clientSecret: config.google.clientSecret,
      redirectUri,
    });

  return {
    start(discordUserId) {
      const now = Date.now();
      purgeExpired(now);
      const state = randomUUID();
      pending.set(state, { discordUserId, expiresAt: now + STATE_TTL_MS });
      return buildAuthUrl(newExchangeClient(), state);
    },

    async complete(code, state) {
      const entry = pending.get(state);
      // ワンタイム: 検証の成否によらず即座に無効化する
      pending.delete(state);
      if (!entry) {
        throw new Error("state が不正か、有効期限が切れています");
      }
      if (entry.expiresAt <= Date.now()) {
        throw new Error("認可の有効期限が切れています。/auth start をやり直してください");
      }

      const { tokens } = await newExchangeClient().getToken(code);
      if (!tokens.refresh_token) {
        throw new Error(
          "refresh_token が返されませんでした。Googleアカウントのセキュリティ設定から" +
            "このアプリのアクセス権を削除して、もう一度お試しください",
        );
      }

      await store.update((data) => {
        data.google.refreshToken = tokens.refresh_token as string;
      });
      // 稼働中のクライアントへ即時反映（再起動なしでアップロードが復旧する）
      liveClient.setCredentials({ refresh_token: tokens.refresh_token });

      logger.info("Google refresh token updated", {
        discordUserId: entry.discordUserId,
      });
      return { discordUserId: entry.discordUserId };
    },

    async status() {
      if (!store.get().google.refreshToken) {
        return { configured: false, valid: false };
      }
      try {
        await getAccessToken(liveClient);
        return { configured: true, valid: true };
      } catch (error) {
        return {
          configured: true,
          valid: false,
          error:
            error instanceof GoogleAuthExpiredError
              ? "refresh token が失効しています"
              : error instanceof Error
                ? error.message
                : String(error),
        };
      }
    },
  };
}
