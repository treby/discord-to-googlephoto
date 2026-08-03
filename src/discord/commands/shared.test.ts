import { describe, expect, it } from "vitest";
import { buildFieldEmbeds, truncateForDiscord } from "./shared.js";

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

describe("buildFieldEmbeds", () => {
  it("25フィールドごとにEmbedへ分割する", () => {
    const fields = Array.from({ length: 26 }, (_, i) => ({
      name: `n${i}`,
      value: `v${i}`,
    }));
    const { embeds, truncated } = buildFieldEmbeds(fields);
    expect(truncated).toBe(false);
    expect(embeds).toHaveLength(2);
    expect(embeds[0].fields).toHaveLength(25);
    expect(embeds[1].fields).toHaveLength(1);
  });

  it("上限を超えるフィールド値は切り詰める", () => {
    const { embeds } = buildFieldEmbeds([
      { name: "n", value: "v".repeat(2000) },
    ]);
    const value = embeds[0].fields?.[0].value ?? "";
    expect(value.length).toBeLessThanOrEqual(1024);
    expect(value.endsWith("…")).toBe(true);
  });

  it("全Embed合算が6000文字を超える分は打ち切ってtruncatedを返す", () => {
    // 1フィールド = name 2文字 + value 1000文字 = 1002文字 → 5件目まで格納できる
    const fields = Array.from({ length: 10 }, (_, i) => ({
      name: `n${i}`,
      value: "x".repeat(1000),
    }));
    const { embeds, truncated } = buildFieldEmbeds(fields);
    expect(truncated).toBe(true);
    expect(embeds).toHaveLength(1);
    expect(embeds[0].fields).toHaveLength(5);
  });

  it("フィールドが空ならEmbedも空になる", () => {
    const { embeds, truncated } = buildFieldEmbeds([]);
    expect(embeds).toHaveLength(0);
    expect(truncated).toBe(false);
  });
});
