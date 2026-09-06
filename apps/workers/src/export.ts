import type { Env } from "./index";
import type { PowerLog } from "@energy-monitor/types";

/** D1 の ts は UTC で保存されるため、JST に直してから日付を取り出す */
export const toJstDateString = (d: Date): string =>
  new Date(d.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

/**
 * 直前に終了した JST の日付を返す。
 * JST 0 時台に走る cron から「昨日ぶん」を指すために使う。
 */
export const previousJstDate = (now: Date): string =>
  toJstDateString(new Date(now.getTime() - 24 * 60 * 60 * 1000));

export class R2NotConfiguredError extends Error {
  constructor() {
    super("R2 binding is not configured");
    this.name = "R2NotConfiguredError";
  }
}

/**
 * 指定日 (JST) の電力ログを CSV にして R2 の `daily/<date>.csv` に保存する。
 *
 * HTTP ハンドラと Cron の双方から呼ぶため、ここには HTTP 固有の処理を置かない。
 */
export async function exportDailyCsv(env: Env, date: string): Promise<{ rows: number }> {
  const { results } = await env.DB.prepare(
    `SELECT ts, watts, ampere, cum_raw, cum_kwh FROM power_log
     WHERE date(ts, '+9 hours') = ? ORDER BY ts ASC`,
  )
    .bind(date)
    .all<PowerLog>();

  const csv = [
    "ts,watts,ampere,cum_raw,cum_kwh",
    ...results.map((r) => `${r.ts},${r.watts},${r.ampere},${r.cum_raw},${r.cum_kwh}`),
  ].join("\n");

  if (!env.R2) throw new R2NotConfiguredError();

  await env.R2.put(`daily/${date}.csv`, csv, {
    httpMetadata: { contentType: "text/csv" },
  });

  return { rows: results.length };
}
