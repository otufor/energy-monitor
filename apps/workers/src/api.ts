import { Hono } from "hono";
import type { Env } from "./index";
import type { PowerLog, DailySummary } from "@energy-monitor/types";

// JST の 1 日分を抽出する条件。対象日 (YYYY-MM-DD) を 2 回 bind する。
// ts (UTC) を関数で加工すると idx_power_log_ts が効かず全件スキャンになるため、範囲で比較する。
const JST_DAY_FILTER = `ts >= datetime(?, '-9 hours') AND ts < datetime(?, '+1 day', '-9 hours')`;

export const powerRouter = new Hono<{ Bindings: Env }>();

// 直近 N 分の電力ログ
powerRouter.get("/power/recent", async (c) => {
  const minutes = parseInt(c.req.query("minutes") ?? "60");
  if (isNaN(minutes) || minutes < 1 || minutes > 10080) {
    return c.json({ error: "minutes must be between 1 and 10080" }, 400);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT ts, watts, ampere, cum_raw, cum_kwh FROM power_log
     WHERE ts >= datetime('now', ? || ' minutes')
     ORDER BY ts ASC`,
  )
    .bind(-minutes)
    .all<PowerLog>();

  return c.json(results);
});

// 時刻範囲の電力ログ (from/to は UTC ISO 文字列)
powerRouter.get("/power/range", async (c) => {
  const from = c.req.query("from");
  const to = c.req.query("to");
  if (!from || !to) return c.json({ error: "from and to are required" }, 400);

  const isValidISO = (s: string) => !isNaN(Date.parse(s));
  if (!isValidISO(from) || !isValidISO(to)) {
    return c.json({ error: "from and to must be valid ISO 8601 date strings" }, 400);
  }

  // Date オブジェクトで正規化することで +09:00 等の非UTC表記も UTC に統一する
  const toDb = (iso: string) =>
    new Date(iso)
      .toISOString()
      .replace("T", " ")
      .replace(/\.\d{3}Z$/, "");

  const { results } = await c.env.DB.prepare(
    `SELECT ts, watts, ampere, cum_raw, cum_kwh FROM power_log
     WHERE ts >= ? AND ts <= ?
     ORDER BY ts ASC`,
  )
    .bind(toDb(from), toDb(to))
    .all<PowerLog>();

  return c.json(results);
});

// 日次サマリー
powerRouter.get("/summary/:date", async (c) => {
  const date = c.req.param("date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return c.json({ error: "date must be in YYYY-MM-DD format" }, 400);
  }
  const row = await c.env.DB.prepare(
    `SELECT
       ? AS date,
       ROUND(COALESCE(MAX(cum_kwh) - MIN(cum_kwh), 0), 3)      AS total_kwh,
       MAX(watts)                                              AS peak_watts,
       (SELECT ts FROM power_log
        WHERE ${JST_DAY_FILTER}
        ORDER BY watts DESC LIMIT 1)                           AS peak_time,
       ROUND(AVG(watts), 1)                                    AS avg_watts
     FROM power_log
     WHERE ${JST_DAY_FILTER}`,
  )
    .bind(date, date, date, date, date)
    .first<Omit<DailySummary, "cost_yen">>();

  if (!row) return c.json({ error: "No data" }, 404);

  const costPerKwh = parseFloat(c.env.COST_PER_KWH);
  return c.json({ ...row, cost_yen: Math.round(row.total_kwh * costPerKwh) });
});

// 日次 CSV → R2 へ保存
powerRouter.post("/export/daily", async (c) => {
  const { date } = await c.req.json<{ date: string }>();
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return c.json({ error: "date must be in YYYY-MM-DD format" }, 400);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT ts, watts, ampere, cum_raw, cum_kwh FROM power_log
     WHERE ${JST_DAY_FILTER} ORDER BY ts ASC`,
  )
    .bind(date, date)
    .all<PowerLog>();

  const csv = [
    "ts,watts,ampere,cum_raw,cum_kwh",
    ...results.map((r) => `${r.ts},${r.watts},${r.ampere},${r.cum_raw},${r.cum_kwh}`),
  ].join("\n");

  if (!c.env.R2) return c.json({ error: "R2 binding is not configured" }, 503);
  await c.env.R2.put(`daily/${date}.csv`, csv, {
    httpMetadata: { contentType: "text/csv" },
  });

  return c.json({ ok: true, rows: results.length });
});
