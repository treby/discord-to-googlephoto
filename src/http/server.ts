import http from "node:http";
import { OAUTH_CALLBACK_PATH, type AuthService } from "../auth/authService.js";
import { logger } from "../utils/logger.js";

function page(title: string, body: string): string {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
body{font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;
max-width:34rem;margin:0 auto;padding:3rem 1.5rem;line-height:1.7;color:#1a1a1a}
h1{font-size:1.3rem;margin:0 0 .75rem}p{margin:0 0 .5rem;color:#444}
@media(prefers-color-scheme:dark){body{background:#16171a;color:#e8e8e8}p{color:#b4b4b4}}
</style></head><body><h1>${title}</h1>${body}</body></html>`;
}

/**
 * OAuthコールバック受け口とヘルスチェックだけを持つ最小のHTTPサーバ。
 *
 * Railwayでは PORT でlistenしているサービスに公開ドメインが割り当てられるため、
 * このサーバの存在自体が公開URLの発行条件も兼ねている。
 */
export function createHttpServer(authService: AuthService): http.Server {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");

    if (req.method === "GET" && url.pathname === "/healthz") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("ok");
      return;
    }

    if (req.method === "GET" && url.pathname === OAUTH_CALLBACK_PATH) {
      void handleCallback(authService, url, res);
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("not found");
  });
}

async function handleCallback(
  authService: AuthService,
  url: URL,
  res: http.ServerResponse,
): Promise<void> {
  const html = (status: number, title: string, body: string) => {
    res.writeHead(status, {
      "Content-Type": "text/html; charset=utf-8",
      // URLに認可コードとstateが載るため、Refererとして外部へ渡さない
      "Referrer-Policy": "no-referrer",
    });
    res.end(page(title, body));
  };

  const deniedReason = url.searchParams.get("error");
  if (deniedReason) {
    logger.warn("OAuth callback returned an error", { error: deniedReason });
    html(
      400,
      "認可がキャンセルされました",
      `<p>Discordで <code>/auth start</code> をやり直してください。</p>`,
    );
    return;
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) {
    html(
      400,
      "リクエストが不正です",
      "<p>認可コードまたはstateがありません。</p>",
    );
    return;
  }

  try {
    await authService.complete(code, state);
    html(
      200,
      "認可が完了しました",
      "<p>このタブは閉じて構いません。Discordに戻ってご利用ください。</p>",
    );
  } catch (error) {
    logger.error("Failed to complete OAuth flow", { error });
    html(
      400,
      "認可に失敗しました",
      `<p>${escapeHtml(error instanceof Error ? error.message : String(error))}</p>` +
        "<p>Discordで <code>/auth start</code> をやり直してください。</p>",
    );
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
