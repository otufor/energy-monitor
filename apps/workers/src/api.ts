import { Hono } from "hono";
import type { Env } from "./index";
import type { PowerLog, DailySummary } from "@energy-monitor/types";

export const powerRouter = new Hono<{ Bindings: Env }>();

/** 1 レスポンスで返す最大データ点数 */
const MAX_POINTS = 2000;

/** 集約に使えるバケット秒数（1分・5分・15分・30分・1時間・3時間・6時間・1日） */
const BUCKET_SECONDS = [60, 300, 900, 1800, 3600, 10800, 21600, 86400] as const;

/** 生データの記録間隔（毎分 1 行） */
const RAW_BUCKET_SECONDS = BUCKET_SECONDS[0];

/**
 * 期間幅を MAX_POINTS 点以内に収める最小のバケット秒数を返す。
 *
 * 件数で打ち切ると期間の後半が欠落して解析結果が静かに壊れるため、
 * 常に全期間をカバーしたまま粒度だけを落とす。
 */
const pickBucketSeconds = (spanSeconds: number): number =>
  BUCKET_SECONDS.find((b) => spanSeconds / b <= MAX_POINTS) ?? BUCKET_SECONDS.at(-1)!;

/**
 * resolution クエリパラメータを解釈する。
 * 未指定なら null（＝期間幅から自動決定）、不正値なら "invalid" を返す。
 */
const parseResolution = (raw: string | undefined): number | null | "invalid" => {
  if (raw === undefined) return null;
  const n = Number(raw);
  return (BUCKET_SECONDS as readonly number[]).includes(n) ? n : "invalid";
};

const RESOLUTION_ERROR = `resolution must be one of: ${BUCKET_SECONDS.join(", ")}`;

/** 生データをそのまま返すクエリの SELECT 句 */
const RAW_COLUMNS = "ts, watts, ampere, cum_raw, cum_kwh";

/**
 * バケット集約クエリの SELECT 句。
 *
 * watts は平均だが、ピークこそがこのプロダクトの主信号（高負荷イベントの
 * 原因究明）なので、平均で潰さずに watts_max を別フィールドで併せて返す。
 * cum_raw / cum_kwh は単調増加カウンターなので MAX が正しい。
 */
const bucketColumns = () => `
  datetime((CAST(strftime('%s', ts) AS INTEGER) / ?) * ?, 'unixepoch') AS ts,
  ROUND(AVG(watts), 1)  AS watts,
  MAX(watts)            AS watts_max,
  ROUND(AVG(ampere), 2) AS ampere,
  MAX(cum_raw)          AS cum_raw,
  MAX(cum_kwh)          AS cum_kwh`;

// 直近 N 分の電力ログ
powerRouter.get("/power/recent", async (c) => {
  const minutes = parseInt(c.req.query("minutes") ?? "60", 10);
  if (isNaN(minutes) || minutes < 1 || minutes > 10080) {
    return c.json({ error: "minutes must be between 1 and 10080" }, 400);
  }

  const resolution = parseResolution(c.req.query("resolution"));
  if (resolution === "invalid") return c.json({ error: RESOLUTION_ERROR }, 400);
  const bucket = resolution ?? pickBucketSeconds(minutes * 60);

  const stmt =
    bucket === RAW_BUCKET_SECONDS
      ? c.env.DB.prepare(
          `SELECT ${RAW_COLUMNS} FROM power_log
     WHERE ts >= datetime('now', ? || ' minutes')
     ORDER BY ts ASC`,
        ).bind(-minutes)
      : c.env.DB.prepare(
          `SELECT ${bucketColumns()}
     FROM power_log
     WHERE ts >= datetime('now', ? || ' minutes')
     GROUP BY CAST(strftime('%s', ts) AS INTEGER) / ?
     ORDER BY ts ASC`,
        ).bind(bucket, bucket, -minutes, bucket);

  const { results } = await stmt.all<PowerLog>();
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

  const resolution = parseResolution(c.req.query("resolution"));
  if (resolution === "invalid") return c.json({ error: RESOLUTION_ERROR }, 400);

  // Date オブジェクトで正規化することで +09:00 等の非UTC表記も UTC に統一する
  const toDb = (iso: string) =>
    new Date(iso)
      .toISOString()
      .replace("T", " ")
      .replace(/\.\d{3}Z$/, "");

  const spanSeconds = Math.abs(Date.parse(to) - Date.parse(from)) / 1000;
  const bucket = resolution ?? pickBucketSeconds(spanSeconds);

  const stmt =
    bucket === RAW_BUCKET_SECONDS
      ? c.env.DB.prepare(
          `SELECT ${RAW_COLUMNS} FROM power_log
     WHERE ts >= ? AND ts <= ?
     ORDER BY ts ASC`,
        ).bind(toDb(from), toDb(to))
      : c.env.DB.prepare(
          `SELECT ${bucketColumns()}
     FROM power_log
     WHERE ts >= ? AND ts <= ?
     GROUP BY CAST(strftime('%s', ts) AS INTEGER) / ?
     ORDER BY ts ASC`,
        ).bind(bucket, bucket, toDb(from), toDb(to), bucket);

  const { results } = await stmt.all<PowerLog>();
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
        WHERE date(ts, '+9 hours') = ? ORDER BY watts DESC LIMIT 1) AS peak_time,
       ROUND(AVG(watts), 1)                                    AS avg_watts
     FROM power_log
     WHERE date(ts, '+9 hours') = ?`,
  )
    .bind(date, date, date)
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
     WHERE date(ts, '+9 hours') = ? ORDER BY ts ASC`,
  )
    .bind(date)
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
