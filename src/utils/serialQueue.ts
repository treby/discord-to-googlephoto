/**
 * 非同期処理を1件ずつ順番に実行するキューを作る。
 *
 * 前のタスクの成否に関わらず次のタスクを実行する。片方だけを繋ぐと、
 * 一度失敗した時点でキューが拒否済みPromiseになり、以降のタスクが
 * 永久に実行されなくなる（jsonStoreで実際に起きたバグの再発防止）。
 */
export function createSerialQueue(): <T>(fn: () => Promise<T>) => Promise<T> {
  let tail: Promise<void> = Promise.resolve();
  return function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = tail.then(fn, fn);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}
