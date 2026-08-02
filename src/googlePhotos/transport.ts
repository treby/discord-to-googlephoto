import {
  getAccessToken,
  PHOTOS_API_BASE,
  type OAuth2Client,
} from "./client.js";
import { NonRetryableError, RetryableError } from "./errors.js";
import { logger } from "../utils/logger.js";
import { createSerialQueue } from "../utils/serialQueue.js";

const MAX_RETRIES = 2;
const BASE_DELAY_MS = 1000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 一時的なエラー(5xx/429)のみ最大2回まで指数バックオフでリトライする。
 * 認証エラー(401)等はNonRetryableErrorとして即座に投げる。
 */
async function withRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (error instanceof NonRetryableError || attempt === MAX_RETRIES) {
        throw error;
      }
      const delay = BASE_DELAY_MS * 2 ** attempt;
      logger.warn(`${label} failed, retrying`, {
        attempt: attempt + 1,
        delayMs: delay,
        error,
      });
      await sleep(delay);
    }
  }
  throw lastError;
}

/**
 * Photos Library APIの「concurrent write request」クォータ対策として、
 * 書き込み系リクエスト(uploads/batchCreate/albums)を1件ずつ直列実行するグローバルキュー。
 * 添付が複数のメッセージや、複数メッセージがほぼ同時に届いた場合でも
 * 同時に複数の書き込みリクエストが飛ばないようにする。
 */
const enqueueWrite = createSerialQueue();

async function readErrorBody(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 500);
  } catch {
    return "(failed to read response body)";
  }
}

/**
 * Photos APIリクエストの共通処理。
 * アクセストークン取得(自動リフレッシュ込み)とHTTPエラーの分類、
 * 一時的エラーのリトライまでを担い、成功時のResponseを返す。
 *
 * 書き込み(POST)のみ直列化キューを通す。読み取り(GET)は同時実行クォータの
 * 対象外なので、キューを通さずコマンドの応答性を優先する。
 */
export async function photosRequest(
  auth: OAuth2Client,
  options: {
    label: string;
    method: "GET" | "POST";
    path: string;
    headers?: Record<string, string>;
    body?: string | Uint8Array;
  },
): Promise<Response> {
  const send = async (): Promise<Response> => {
    const token = await getAccessToken(auth);
    const response = await fetch(`${PHOTOS_API_BASE}${options.path}`, {
      method: options.method,
      headers: { Authorization: `Bearer ${token}`, ...options.headers },
      body: options.body,
    });
    if (!response.ok) {
      const message = `${options.label}: HTTP ${response.status} ${await readErrorBody(response)}`;
      if (response.status >= 500 || response.status === 429) {
        throw new RetryableError(message, response.status);
      }
      throw new NonRetryableError(message, response.status);
    }
    return response;
  };

  return withRetry(options.label, () =>
    options.method === "POST" ? enqueueWrite(send) : send(),
  );
}
