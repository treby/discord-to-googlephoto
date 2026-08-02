import { describe, expect, it } from "vitest";
import { createSerialQueue } from "./serialQueue.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("createSerialQueue", () => {
  it("投入順に1件ずつ実行される（後続が先行の完了を待つ）", async () => {
    const enqueue = createSerialQueue();
    const order: string[] = [];

    await Promise.all([
      enqueue(async () => {
        order.push("start-1");
        await sleep(20);
        order.push("end-1");
      }),
      enqueue(async () => {
        order.push("start-2");
        order.push("end-2");
      }),
    ]);

    expect(order).toEqual(["start-1", "end-1", "start-2", "end-2"]);
  });

  it("タスクの戻り値がそのまま返る", async () => {
    const enqueue = createSerialQueue();

    await expect(enqueue(async () => 42)).resolves.toBe(42);
  });

  it("タスクの失敗は呼び出し元にそのまま伝播する", async () => {
    const enqueue = createSerialQueue();

    await expect(
      enqueue(async () => {
        throw new Error("task failed");
      }),
    ).rejects.toThrow("task failed");
  });

  it("先行タスクが失敗しても後続タスクは実行される", async () => {
    const enqueue = createSerialQueue();

    const first = enqueue(async () => {
      throw new Error("first failed");
    });
    const second = enqueue(async () => "second ok");

    await expect(first).rejects.toThrow("first failed");
    await expect(second).resolves.toBe("second ok");
  });
});
