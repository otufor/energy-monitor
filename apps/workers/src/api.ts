import { Hono, type Context } from "hono";
import {
  dailySummaryFromLogs,
  DEFAULT_ALERT_THRESHOLD_WATTS,
  jstDayUtcBounds,
  parseAlertThreshold,
  todayJstDateString,
  type PowerLog,
} from "@energy-monitor/types";
import { withD1Retry } from "./d1";
import { exportDailyCsv, R2NotConfiguredError } from "./export";
import type { Env } from "./env";

export const powerRouter = new Hono<{ Bindings: Env }>();

/** 1 レスポンスで返す最大データ点数（明示 resolution の上限） */
const MAX_POINTS = 2000;

/**
 * チャート自動粒度の目標点数。幅 ~800px の Area ではこれ以上増やしても
 * 見た目は変わらず、SVG path が重くなるだけ。1 日を超える期間に適用する。
 */
const CHART_POINTS = 720;

const DAY_SECONDS = 86_400;

/** /power/recent の最大期間（分）。ダッシュボードの「1ヶ月」= 30 日に合わせる */
const MAX_RECENT_MINUTES = 43_200;

/** 集約に使えるバケット秒数（1分・5分・15分・30分・1時間・3時間・6時間・1日） */
const BUCKET_SECONDS = [60, 300, 900, 1800, 3600, 10800, 21600, 86400] as const;

/** 生データの記録間隔（毎分 1 行） */
const RAW_BUCKET_SECONDS = BUCKET_SECONDS[0];

/**
 * 期間幅を maxPoints 点以内に収める最小のバケット秒数を返す。
 *
 * 件数で打ち切ると期間の後半が欠落して解析結果が静かに壊れるため、
 * 常に全期間をカバーしたまま粒度だけを落とす。
 */
export const pickBucketSeconds = (spanSeconds: number, maxPoints = MAX_POINTS): number =>
  BUCKET_SECONDS.find((b) => spanSeconds / b <= maxPoints) ?? BUCKET_SECONDS.at(-1)!;

/**
 * 実際に使うバケット秒数。
 * 明示 resolution が MAX_POINTS を超える点数になる場合は自動粒度へ落とす。
 * 未指定なら 1 日超はチャート向け 720 点、それ以内は最大 2000 点。
 */
export const resolveBucket = (spanSeconds: number, resolution: number | null): number => {
  if (resolution !== null) {
    return spanSeconds / resolution <= MAX_POINTS ? resolution : pickBucketSeconds(spanSeconds);
  }
  return pickBucketSeconds(spanSeconds, spanSeconds > DAY_SECONDS ? CHART_POINTS : MAX_POINTS);
};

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
 * cum_raw / cum_kwh は区間の最後の計測値を返す。上限を超えると 0 に戻るため、
 * MAX では戻る前の値が残る。ts は 19 文字固定なので、値を後ろにつないだ文字列の
 * 最大が最後の行になり、20 文字目からがその値になる。
 *
 * D1 は JS の数値を REAL として bind する。CAST しないと割り算の端数が残り、
 * 1 行ずつ別のバケットになって間引かれない。
 */
const BUCKET_COLUMNS = `
  datetime((CAST(strftime('%s', ts) AS INTEGER) / CAST(? AS INTEGER)) * ?, 'unixepoch') AS ts,
  ROUND(AVG(watts), 1)  AS watts,
  MAX(watts)            AS watts_max,
  ROUND(AVG(ampere), 2) AS ampere,
  CAST(substr(MAX(ts || cum_raw), 20) AS INTEGER) AS cum_raw,
  CAST(substr(MAX(ts || cum_kwh), 20) AS REAL)    AS cum_kwh`;

/** D1 の ts 列と比較できる "YYYY-MM-DD HH:MM:SS" (UTC) に正規化する */
const toDbTimestamp = (iso: string) =>
  new Date(iso)
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d{3}Z$/, "");

const isValidISO = (s: string) => !isNaN(Date.parse(s));

type AppContext = Context<{ Bindings: Env }>;

const costPerKwhOf = (env: Env): number => {
  const n = parseFloat(env.COST_PER_KWH);
  return Number.isFinite(n) ? n : 0;
};

/** 生ログからサマリーを組み立てる。行が無ければ 404 */
const jsonSummary = (c: AppContext, date: string, logs: PowerLog[]) => {
  const summary = dailySummaryFromLogs(date, logs, costPerKwhOf(c.env));
  if (!summary) return c.json({ error: "No data" }, 404);
  return c.json(summary);
};

/**
 * 期間条件に bucket 粒度を適用した SELECT を組み立てる。
 *
 * 生データと集約とで SELECT 句・GROUP BY・バインド順がまとめて変わるため、
 * /power/recent と /power/range の双方を必ずここに通し、
 * 片側だけ直して静かに食い違うことがないようにする。
 */
const preparePowerQuery = (
  db: D1Database,
  bucket: number,
  whereSql: string,
  whereBinds: (string | number)[],
) =>
  bucket === RAW_BUCKET_SECONDS
    ? db
        .prepare(
          `SELECT ${RAW_COLUMNS} FROM power_log
     WHERE ${whereSql}
     ORDER BY ts ASC`,
        )
        .bind(...whereBinds)
    : db
        .prepare(
          `SELECT ${BUCKET_COLUMNS}
     FROM power_log
     WHERE ${whereSql}
     GROUP BY CAST(strftime('%s', ts) AS INTEGER) / CAST(? AS INTEGER)
     ORDER BY ts ASC`,
        )
        .bind(bucket, bucket, ...whereBinds, bucket);

// 直近 N 分の電力ログ
powerRouter.get("/power/recent", async (c) => {
  const minutes = parseInt(c.req.query("minutes") ?? "60", 10);
  if (isNaN(minutes) || minutes < 1 || minutes > MAX_RECENT_MINUTES) {
    return c.json({ error: `minutes must be between 1 and ${MAX_RECENT_MINUTES}` }, 400);
  }

  const resolution = parseResolution(c.req.query("resolution"));
  if (resolution === "invalid") return c.json({ error: RESOLUTION_ERROR }, 400);
  const bucket = resolveBucket(minutes * 60, resolution);
  const from = toDbTimestamp(new Date(Date.now() - minutes * 60_000).toISOString());

  const { results } = await withD1Retry(() =>
    preparePowerQuery(c.env.DB, bucket, "ts >= ?", [from]).all<PowerLog>(),
  );
  return c.json(results);
});

// 時刻範囲の電力ログ (from/to は UTC ISO 文字列)
powerRouter.get("/power/range", async (c) => {
  const from = c.req.query("from");
  const to = c.req.query("to");
  if (!from || !to) return c.json({ error: "from and to are required" }, 400);
  if (!isValidISO(from) || !isValidISO(to)) {
    return c.json({ error: "from and to must be valid ISO 8601 date strings" }, 400);
  }

  const resolution = parseResolution(c.req.query("resolution"));
  if (resolution === "invalid") return c.json({ error: RESOLUTION_ERROR }, 400);

  const spanSeconds = Math.abs(Date.parse(to) - Date.parse(from)) / 1000;
  const bucket = resolveBucket(spanSeconds, resolution);

  // toDbTimestamp で正規化することで +09:00 等の非UTC表記も UTC に統一する
  const { results } = await withD1Retry(() =>
    preparePowerQuery(c.env.DB, bucket, "ts >= ? AND ts <= ?", [
      toDbTimestamp(from),
      toDbTimestamp(to),
    ]).all<PowerLog>(),
  );
  return c.json(results);
});

// 直近 N 分のサマリー。チャートのライブ期間と揃える。間引かず生ログから集計する。
powerRouter.get("/summary/recent", async (c) => {
  const minutes = parseInt(c.req.query("minutes") ?? "60", 10);
  if (isNaN(minutes) || minutes < 1 || minutes > MAX_RECENT_MINUTES) {
    return c.json({ error: `minutes must be between 1 and ${MAX_RECENT_MINUTES}` }, 400);
  }

  const from = toDbTimestamp(new Date(Date.now() - minutes * 60_000).toISOString());
  const { results } = await withD1Retry(() =>
    c.env.DB.prepare(
      `SELECT ${RAW_COLUMNS} FROM power_log
     WHERE ts >= ? ORDER BY ts ASC`,
    )
      .bind(from)
      .all<PowerLog>(),
  );
  return jsonSummary(c, todayJstDateString(), results);
});

// 任意 UTC 範囲のサマリー。チャートの履歴・ズーム範囲と揃える。
powerRouter.get("/summary/range", async (c) => {
  const from = c.req.query("from");
  const to = c.req.query("to");
  if (!from || !to) return c.json({ error: "from and to are required" }, 400);
  if (!isValidISO(from) || !isValidISO(to)) {
    return c.json({ error: "from and to must be valid ISO 8601 date strings" }, 400);
  }

  const { results } = await withD1Retry(() =>
    c.env.DB.prepare(
      `SELECT ${RAW_COLUMNS} FROM power_log
     WHERE ts >= ? AND ts <= ? ORDER BY ts ASC`,
    )
      .bind(toDbTimestamp(from), toDbTimestamp(to))
      .all<PowerLog>(),
  );
  return jsonSummary(c, toDbTimestamp(from).slice(0, 10), results);
});

// 日次サマリー。total_kwh は wrap 込みの期間消費電力量。
powerRouter.get("/summary/:date", async (c) => {
  const date = c.req.param("date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return c.json({ error: "date must be in YYYY-MM-DD format" }, 400);
  }
  const { fromUtc, toUtc } = jstDayUtcBounds(date);
  const { results } = await withD1Retry(() =>
    c.env.DB.prepare(
      `SELECT ${RAW_COLUMNS} FROM power_log
     WHERE ts >= ? AND ts < ? ORDER BY ts ASC`,
    )
      .bind(fromUtc, toUtc)
      .all<PowerLog>(),
  );
  return jsonSummary(c, date, results);
});

// 高負荷閾値。チャートと notebook が collector と同じ値を読む。
powerRouter.get("/config", (c) => {
  const watts = parseAlertThreshold(c.env.ALERT_THRESHOLD_WATTS) ?? DEFAULT_ALERT_THRESHOLD_WATTS;
  return c.json({ alert_threshold_watts: watts });
});

// 日次 CSV → R2 へ保存
powerRouter.post("/export/daily", async (c) => {
  const { date } = await c.req.json<{ date: string }>();
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return c.json({ error: "date must be in YYYY-MM-DD format" }, 400);
  }

  try {
    const { rows } = await exportDailyCsv(c.env, date);
    return c.json({ ok: true, rows });
  } catch (e) {
    if (e instanceof R2NotConfiguredError) {
      return c.json({ error: e.message }, 503);
    }
    throw e;
  }
});
