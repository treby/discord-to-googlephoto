import { constants } from "node:fs";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { logger } from "../utils/logger.js";
import { createSerialQueue } from "../utils/serialQueue.js";
import {
  buildNextSettings,
  emptySettings,
  settingsSchema,
  type SettingsData,
  type SettingsStore,
} from "./types.js";

export const SETTINGS_FILE_NAME = "settings.json";

/**
 * JSONファイル1枚で設定を保持するストア。Railwayのボリューム上に置く想定。
 *
 * 書き込みは「一時ファイルへ書いてrename」で行う。renameは同一ファイルシステム上では
 * アトミックなので、書き込み途中にプロセスが落ちても本体ファイルが壊れない。
 */
export async function createJsonStore(dataDir: string): Promise<SettingsStore> {
  const filePath = path.join(dataDir, SETTINGS_FILE_NAME);
  const tmpPath = `${filePath}.tmp`;

  await mkdir(dataDir, { recursive: true });
  await assertWritable(dataDir);

  let data = await readSettings(filePath);

  const writeToDisk = async () => {
    const serialized = JSON.stringify(data, null, 2);
    await writeFile(tmpPath, serialized, "utf8");
    await rename(tmpPath, filePath);
  };

  // 書き込みの取りこぼし・競合を防ぐため直列化する。
  // 複数のスラッシュコマンドがほぼ同時に実行されても順番に永続化される。
  const enqueue = createSerialQueue();
  const persist = () => enqueue(writeToDisk);

  return {
    get: () => data,
    update: async (mutate) => {
      // 途中で例外が出た場合にメモリ上の状態を壊さないよう、コピーに対して変更を適用する
      const prev = data;
      const draft = buildNextSettings(data, mutate);
      data = draft;
      try {
        await persist();
      } catch (error) {
        // 永続化に失敗した変更はメモリからも巻き戻す。呼び出し側はエラー応答を返すため、
        // メモリ上だけ変更が生きているとエラー応答と実際の状態が食い違ってしまう。
        // 後続のupdateが既にdataを進めている場合はそちらに委ねる（書き込みはキュー直列）
        if (data === draft) data = prev;
        throw error;
      }
    },
  };
}

/**
 * データディレクトリが実際に書き込めることを起動時に確認する。
 *
 * Railwayでボリュームのマウントを忘れると、アプリはコンテナのエフェメラルな
 * ファイルシステムに書き込み、次のデプロイで無言でデータが消える。
 * ここで落としても検知はできないが、少なくとも権限まわりの問題は起動時に分かる。
 */
async function assertWritable(dir: string): Promise<void> {
  try {
    await access(dir, constants.W_OK);
  } catch (error) {
    throw new Error(
      `データディレクトリに書き込めません: ${dir}\n` +
        `Railwayの場合、サービスにボリュームがマウントされているか確認してください。`,
      { cause: error },
    );
  }
}

async function readSettings(filePath: string): Promise<SettingsData> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      logger.info("Settings file not found, starting with empty settings", {
        filePath,
      });
      return emptySettings();
    }
    throw error;
  }

  // 壊れたファイルを空設定で上書きすると復旧不能になるため、ここでは黙って握りつぶさない
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `設定ファイルのJSONが壊れています: ${filePath}\n` +
        `手動で修正するか、Railwayのボリュームバックアップからリストアしてください。`,
      { cause: error },
    );
  }

  const result = settingsSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`設定ファイルの内容が不正です: ${filePath}\n${issues}`);
  }
  return result.data;
}
