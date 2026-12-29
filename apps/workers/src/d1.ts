const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * D1 は単一ライターのため、cron の INSERT と読み取りが重なると失敗することがある。
 * 短い指数バックオフで数回だけやり直す。
 */
export async function withD1Retry<T>(op: () => Promise<T>, attempts = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await op();
    } catch (e) {
      last = e;
      if (i === attempts - 1) break;
      await sleep(50 * 2 ** i);
    }
  }
  throw last;
}
