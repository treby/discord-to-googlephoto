import { describe, expect, it } from "vitest";
import {
  albumIdForChannel,
  channelIdsForAlbum,
  deriveUniqueAlias,
  findAlbumByAlias,
  findAlbumById,
  normalizeAlias,
} from "./queries.js";
import { emptySettings, type SettingsData } from "./types.js";

function settings(overrides: Partial<SettingsData> = {}): SettingsData {
  return { ...emptySettings(), ...overrides };
}

describe("normalizeAlias", () => {
  it.each([
    ["Family Photos", "family-photos"],
    ["  UPPER  ", "upper"],
    ["snake_case_name", "snake-case-name"],
    ["multi---hyphen", "multi-hyphen"],
    ["-leading-and-trailing-", "leading-and-trailing"],
    ["記号!!付き@@", "記号付き"],
    ["家族写真", "家族写真"],
    // CJK記号ブロックの々〆〇が削られないこと
    ["日々の写真", "日々の写真"],
    ["〆切〇号", "〆切〇号"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeAlias(input)).toBe(expected);
  });

  it("使える文字が無ければ空文字になる", () => {
    expect(normalizeAlias("!!!")).toBe("");
  });
});

describe("deriveUniqueAlias", () => {
  it("衝突しなければ正規化した値をそのまま使う", () => {
    expect(deriveUniqueAlias(settings(), "Family Photos")).toBe("family-photos");
  });

  it("既存と衝突したら連番を足す", () => {
    const data = settings({
      albums: [
        { id: "a", alias: "family", title: "A" },
        { id: "b", alias: "family-2", title: "B" },
      ],
    });

    expect(deriveUniqueAlias(data, "family")).toBe("family-3");
  });

  it("正規化の結果が空なら album にフォールバックする", () => {
    expect(deriveUniqueAlias(settings(), "!!!")).toBe("album");
  });
});

describe("アルバム・チャンネルの参照", () => {
  const data = settings({
    albums: [
      { id: "album-1", alias: "first", title: "1つ目" },
      { id: "album-2", alias: "second", title: "2つ目" },
    ],
    channels: [
      { channelId: "111", albumId: "album-1" },
      { channelId: "222", albumId: "album-1" },
      { channelId: "333", albumId: "album-2" },
    ],
  });

  it("findAlbumByAlias は入力を正規化してから探す", () => {
    expect(findAlbumByAlias(data, "First")?.id).toBe("album-1");
    expect(findAlbumByAlias(data, "unknown")).toBeUndefined();
  });

  it("findAlbumById", () => {
    expect(findAlbumById(data, "album-2")?.alias).toBe("second");
    expect(findAlbumById(data, "nope")).toBeUndefined();
  });

  it("albumIdForChannel は未登録チャンネルで undefined", () => {
    expect(albumIdForChannel(data, "111")).toBe("album-1");
    expect(albumIdForChannel(data, "999")).toBeUndefined();
  });

  it("channelIdsForAlbum は1アルバムに紐づく複数チャンネルを返す", () => {
    expect(channelIdsForAlbum(data, "album-1")).toEqual(["111", "222"]);
    expect(channelIdsForAlbum(data, "album-2")).toEqual(["333"]);
    expect(channelIdsForAlbum(data, "album-3")).toEqual([]);
  });
});
