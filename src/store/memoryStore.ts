import {
  buildNextSettings,
  emptySettings,
  type SettingsData,
  type SettingsStore,
} from "./types.js";

/**
 * テスト用のインメモリ実装。JSONストアと同じ契約
 * （変更はコピーに適用し、スキーマ検証を通ったものだけ反映）を守る。
 */
export function createMemoryStore(
  initial: SettingsData = emptySettings(),
): SettingsStore {
  let data = structuredClone(initial);
  return {
    get: () => data,
    update: async (mutate) => {
      data = buildNextSettings(data, mutate);
    },
  };
}
