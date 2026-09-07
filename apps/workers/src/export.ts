import { jstDayUtcBounds, type PowerLog } from "@energy-monitor/types";
import { withD1Retry } from "./d1";
import type { ExportEnv } from "./env";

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
export async function exportDailyCsv(env: ExportEnv, date: string): Promise<{ rows: number }> {
  const { fromUtc, toUtc } = jstDayUtcBounds(date);
  const { results } = await withD1Retry(() =>
    env.DB.prepare(
      `SELECT ts, watts, ampere, cum_raw, cum_kwh FROM power_log
     WHERE ts >= ? AND ts < ? ORDER BY ts ASC`,
    )
      .bind(fromUtc, toUtc)
      .all<PowerLog>(),
  );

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
