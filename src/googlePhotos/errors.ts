/** リトライ対象外として即失敗させるエラー（401など） */
export class NonRetryableError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "NonRetryableError";
  }
}

/** 一時的なエラー（5xx / 429）。指数バックオフでリトライされる */
export class RetryableError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "RetryableError";
  }
}

/**
 * refresh tokenが失効・取り消しされていてアクセストークンを更新できない状態。
 * リトライしても回復しないため NonRetryableError を継承し、
 * 呼び出し側では「再認可への誘導」というリカバリ手段に分岐させる。
 */
export class GoogleAuthExpiredError extends NonRetryableError {
  constructor(message: string) {
    super(message);
    this.name = "GoogleAuthExpiredError";
  }
}

/**
 * googleapis(gaxios)がトークンエンドポイントから受け取った invalid_grant を判別する。
 *
 * この失敗はPhotos APIのHTTPレスポンスではなく、その手前のトークン更新で起きるため、
 * ステータスコードによる分類とは別に見分ける必要がある。
 */
export function isInvalidGrantError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const data = (error as { response?: { data?: unknown } }).response?.data;
  if (
    typeof data === "object" &&
    data !== null &&
    (data as { error?: unknown }).error === "invalid_grant"
  ) {
    return true;
  }
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && message.includes("invalid_grant");
}
