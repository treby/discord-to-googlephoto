import { google } from "googleapis";
import { GoogleAuthExpiredError, isInvalidGrantError } from "./errors.js";

// googleapisが内部で使うgoogle-auth-libraryのコピーと型を一致させるため、
// 実際に生成するインスタンスの型から導出する
export type OAuth2Client = InstanceType<typeof google.auth.OAuth2>;

/**
 * 要求するスコープ。
 *
 * - appendonly:              アップロード / mediaItems作成 / アルバム作成
 * - readonly.appcreateddata: このアプリが作成したアルバムの一覧取得 (/albums list)
 *
 * 2025年3月末に photoslibrary / photoslibrary.readonly / photoslibrary.sharing は
 * 廃止されたが、この2つは残っており、Google公式でも併用が推奨されている。
 * いずれも「このアプリが作成したデータ」しか触れないため過剰権限にならない。
 */
export const PHOTOS_SCOPES = [
  "https://www.googleapis.com/auth/photoslibrary.appendonly",
  "https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata",
] as const;

export const PHOTOS_API_BASE = "https://photoslibrary.googleapis.com/v1";

export interface GoogleAuthOptions {
  clientId: string;
  clientSecret: string;
  refreshToken?: string;
  redirectUri?: string;
}

/**
 * OAuth2クライアントを生成する。refreshTokenを渡した場合、
 * アクセストークンの自動更新は googleapis ライブラリ側が行う。
 */
export function createOAuth2Client(options: GoogleAuthOptions): OAuth2Client {
  const client = new google.auth.OAuth2(
    options.clientId,
    options.clientSecret,
    options.redirectUri,
  );
  if (options.refreshToken) {
    client.setCredentials({ refresh_token: options.refreshToken });
  }
  return client;
}

/** 認可URLを生成する。再認可でも必ず refresh_token を再発行させる。 */
export function buildAuthUrl(client: OAuth2Client, state: string): string {
  return client.generateAuthUrl({
    access_type: "offline",
    scope: [...PHOTOS_SCOPES],
    prompt: "consent",
    include_granted_scopes: true,
    state,
  });
}

/**
 * 現在有効なアクセストークンを取得する（期限切れなら自動リフレッシュされる）。
 * refresh tokenが失効している場合は GoogleAuthExpiredError を投げる。
 */
export async function getAccessToken(client: OAuth2Client): Promise<string> {
  if (!client.credentials?.refresh_token) {
    throw new GoogleAuthExpiredError(
      "Google refresh token is not configured. Run /auth start to authorize.",
    );
  }
  let token: string | null | undefined;
  try {
    ({ token } = await client.getAccessToken());
  } catch (error) {
    if (isInvalidGrantError(error)) {
      throw new GoogleAuthExpiredError(
        "Google refresh token has been expired or revoked. Run /auth start to re-authorize.",
      );
    }
    throw error;
  }
  if (!token) {
    throw new Error("Failed to obtain Google access token");
  }
  return token;
}
