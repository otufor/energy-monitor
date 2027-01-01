import { jstDayUtcBounds, previousJstDate, type CumSample } from "@energy-monitor/types";
import {
  BASELINE_DAYS,
  DAY_MS,
  fromDbTimestamp,
  HOUR_MS,
  LONG_RANGE_DAYS,
  startOfJstDay,
  toDbTimestamp,
} from "./time";

type PeakRow = { ts: string; watts: number };
type LatestRow = PeakRow & CumSample;
type MarkRow = { hour: number; cum_raw: number | null; cum_kwh: number | null };

export type Snapshot = {
  latest: CumSample & { time: number; watts: number };
  peak: { time: number; watts: number } | null;
  /** from から 1 時間ごとの、各時刻の直前の計測。10 分以内になければ null。 */
  marks: { from: number; readings: (CumSample | null)[] };
};

const LATEST = "SELECT ts, watts, cum_raw, cum_kwh FROM power_log ORDER BY ts DESC LIMIT 1";

const PEAK = `
SELECT ts, watts FROM power_log
WHERE ts >= ? AND ts < ?
ORDER BY watts DESC, ts LIMIT 1`;

// 毎時境界から10分以内の直前の計測行を、ts の索引で引く。
const MARKS = `
WITH RECURSIVE hours(hour, boundary) AS (
  SELECT 0, ?1
  UNION ALL
  SELECT hour + 1, datetime(boundary, '+1 hour') FROM hours WHERE boundary < ?2
)
SELECT hours.hour, p.cum_raw, p.cum_kwh
FROM hours
LEFT JOIN power_log p ON p.id = (
  SELECT id FROM power_log
  WHERE ts >= datetime(hours.boundary, '-10 minutes') AND ts < hours.boundary
  ORDER BY ts DESC LIMIT 1
)`;

export async function readSnapshot(db: D1Database): Promise<Snapshot | null> {
  const latest = await db.prepare(LATEST).first<LatestRow>();
  if (latest === null) return null;

  const now = fromDbTimestamp(latest.ts);
  const yesterday = jstDayUtcBounds(previousJstDate(new Date(now)));
  // 0 時ちょうどの時点では、30 日の集計が前日までの 30 日間を含む。
  const lastRangeDay = startOfJstDay(now - 1);
  const firstMark = lastRangeDay - (LONG_RANGE_DAYS - 1 + BASELINE_DAYS) * DAY_MS;
  const lastMark = Math.floor(now / HOUR_MS) * HOUR_MS;
  const [peaks, marks] = await db.batch<PeakRow | MarkRow>([
    db.prepare(PEAK).bind(yesterday.fromUtc, yesterday.toUtc),
    db.prepare(MARKS).bind(toDbTimestamp(firstMark), toDbTimestamp(lastMark)),
  ]);

  const peak = peaks.results.find((row) => "ts" in row);
  const readings: (CumSample | null)[] = [];
  for (const row of marks.results) {
    if ("hour" in row) {
      const { hour, cum_raw, cum_kwh } = row;
      readings[hour] = cum_raw === null || cum_kwh === null ? null : { cum_raw, cum_kwh };
    }
  }

  return {
    latest: { time: now, watts: latest.watts, cum_raw: latest.cum_raw, cum_kwh: latest.cum_kwh },
    peak: peak ? { time: fromDbTimestamp(peak.ts), watts: peak.watts } : null,
    marks: { from: firstMark, readings },
  };
}
