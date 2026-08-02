import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthService } from "../auth/authService.js";
import { OAUTH_CALLBACK_PATH } from "../auth/authService.js";
import { createHttpServer } from "./server.js";

/**
 * ループバックで実際にlistenして検証する（外部への通信は発生しない）。
 * ポート0を指定してOSに空きポートを割り当てさせる。
 */
describe("createHttpServer", () => {
  let complete: ReturnType<typeof vi.fn>;
  let server: ReturnType<typeof createHttpServer>;
  let baseUrl: string;

  beforeEach(async () => {
    complete = vi.fn(async () => ({ discordUserId: "user-1" }));
    const authService = {
      start: vi.fn(),
      complete,
      status: vi.fn(),
    } as unknown as AuthService;

    server = createHttpServer(authService);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("ヘルスチェックに200を返す", async () => {
    const response = await fetch(`${baseUrl}/healthz`);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
  });

  it("未知のパスは404", async () => {
    const response = await fetch(`${baseUrl}/`);

    expect(response.status).toBe(404);
  });

  it("code と state をそのまま authService に渡し、完了ページを返す", async () => {
    const response = await fetch(
      `${baseUrl}${OAUTH_CALLBACK_PATH}?code=the-code&state=the-state`,
    );

    expect(complete).toHaveBeenCalledWith("the-code", "the-state");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("認可が完了しました");
  });

  it("code が無ければ authService を呼ばずに400", async () => {
    const response = await fetch(`${baseUrl}${OAUTH_CALLBACK_PATH}?state=only-state`);

    expect(response.status).toBe(400);
    expect(complete).not.toHaveBeenCalled();
  });

  it("Google側がerrorを返した場合は交換を試みない", async () => {
    const response = await fetch(
      `${baseUrl}${OAUTH_CALLBACK_PATH}?error=access_denied`,
    );

    expect(response.status).toBe(400);
    expect(complete).not.toHaveBeenCalled();
    expect(await response.text()).toContain("キャンセル");
  });

  it("state検証に失敗した場合はその理由を表示する", async () => {
    complete.mockRejectedValue(new Error("state が不正か、有効期限が切れています"));

    const response = await fetch(
      `${baseUrl}${OAUTH_CALLBACK_PATH}?code=c&state=bogus`,
    );

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("state が不正");
  });

  it("エラーメッセージ内のHTMLはエスケープされる", async () => {
    complete.mockRejectedValue(new Error("<script>alert(1)</script>"));

    const response = await fetch(`${baseUrl}${OAUTH_CALLBACK_PATH}?code=c&state=s`);
    const body = await response.text();

    expect(body).not.toContain("<script>alert(1)</script>");
    expect(body).toContain("&lt;script&gt;");
  });
});
