import { describe, expect, it } from "vitest";
import { truncateForDiscord } from "./shared.js";

/** 孤立サロゲート（ペアが揃っていないUTF-16コード単位）を含むか */
function hasLoneSurrogate(text: string): boolean {
  // 文字列のイテレーションはコードポイント単位なので、
  // 孤立サロゲートだけが1要素として現れる
  return [...text].some((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code >= 0xd800 && code <= 0xdfff;
  });
}

describe("truncateForDiscord", () => {
  it("2000字以内ならそのまま返す", () => {
    const text = "a".repeat(2000);
    expect(truncateForDiscord(text)).toBe(text);
  });

  it("2000字を超えたら省略noticeを付けて上限内に収める", () => {
    const result = truncateForDiscord("a".repeat(2500));
    expect(result).toContain("省略");
    expect(result.length).toBeLessThanOrEqual(2000);
    expect(result.startsWith("a")).toBe(true);
  });

  it("サロゲートペアの途中では切らない", () => {
    // "📷"は2コード単位。noticeの長さが奇数のため、切断位置がペアの途中に落ちる
    const result = truncateForDiscord("📷".repeat(1200));
    expect(result).toContain("省略");
    expect(result.length).toBeLessThanOrEqual(2000);
    expect(hasLoneSurrogate(result)).toBe(false);
    // notice直前は完全な絵文字で終わっている
    const body = result.slice(0, result.indexOf("\n"));
    expect(body.codePointAt(body.length - 2)).toBe("📷".codePointAt(0));
  });
});
