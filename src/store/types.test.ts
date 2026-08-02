import { describe, expect, it } from "vitest";
import {
  buildNextSettings,
  emptySettings,
  settingsSchema,
  type SettingsData,
} from "./types.js";

function settings(overrides: Partial<SettingsData> = {}): SettingsData {
  return { ...emptySettings(), ...overrides };
}

describe("settingsSchema", () => {
  it("重複のない正常データはparseを通る", () => {
    const data = settings({
      albums: [
        { id: "album-1", alias: "first", title: "1つ目" },
        { id: "album-2", alias: "second", title: "2つ目" },
      ],
      channels: [
        { channelId: "111", albumId: "album-1" },
        { channelId: "222", albumId: "album-1" },
      ],
    });

    expect(settingsSchema.parse(data)).toEqual(data);
  });

  it("albums の alias が重複していると弾かれる", () => {
    const data = settings({
      albums: [
        { id: "album-1", alias: "same", title: "1つ目" },
        { id: "album-2", alias: "same", title: "2つ目" },
      ],
    });

    const result = settingsSchema.safeParse(data);
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues[0];
      // 2件目（重複した側）が原因として特定できる
      expect(issue.path).toEqual(["albums", 1, "alias"]);
      expect(issue.message).toContain("same");
      expect(issue.message).toContain("重複");
    }
  });

  it("albums の id が重複していると弾かれる", () => {
    const data = settings({
      albums: [
        { id: "album-1", alias: "first", title: "1つ目" },
        { id: "album-1", alias: "second", title: "2つ目" },
      ],
    });

    const result = settingsSchema.safeParse(data);
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues[0];
      expect(issue.path).toEqual(["albums", 1, "id"]);
      expect(issue.message).toContain("album-1");
    }
  });

  it("channels の channelId が重複していると弾かれる", () => {
    const data = settings({
      albums: [
        { id: "album-1", alias: "first", title: "1つ目" },
        { id: "album-2", alias: "second", title: "2つ目" },
      ],
      channels: [
        { channelId: "111", albumId: "album-1" },
        { channelId: "111", albumId: "album-2" },
      ],
    });

    const result = settingsSchema.safeParse(data);
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues[0];
      expect(issue.path).toEqual(["channels", 1, "channelId"]);
      expect(issue.message).toContain("111");
    }
  });
});

describe("buildNextSettings", () => {
  it("正常な変更を適用した新しいオブジェクトを返し、元のオブジェクトは変わらない", () => {
    const current = settings();

    const next = buildNextSettings(current, (data) => {
      data.albums.push({ id: "album-1", alias: "first", title: "1つ目" });
    });

    expect(next).not.toBe(current);
    expect(next.albums).toHaveLength(1);
    expect(current.albums).toEqual([]);
  });

  it("スキーマ違反の変更はthrowし、元のオブジェクトは変わらない", () => {
    const current = settings({
      albums: [{ id: "album-1", alias: "first", title: "1つ目" }],
    });

    expect(() =>
      buildNextSettings(current, (data) => {
        // channelIdがsnowflakeでない
        data.channels.push({ channelId: "not-a-snowflake", albumId: "album-1" });
      }),
    ).toThrow();

    expect(current.channels).toEqual([]);
  });

  it("mutateにはcurrentとは別のオブジェクトが渡る", () => {
    const current = settings();

    buildNextSettings(current, (draft) => {
      expect(draft).not.toBe(current);
    });
  });
});
