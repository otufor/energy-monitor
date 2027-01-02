import { previousJstDate, sampleDeltaKwh, todayJstDateString } from "@energy-monitor/types";
import type { Snapshot } from "./store";
import {
  BASELINE_DAYS,
  DAY_MS,
  HOUR_MS,
  JST_OFFSET_MS,
  LONG_RANGE_DAYS,
  jstCalendar,
  startOfJstDay,
  toJstTimestamp,
} from "./time";

type Usage = { kwh: number | null; usual_kwh: number | null };

type Range<Unit extends "hour" | "day"> = {
  title: string;
  unit: Unit;
  from: string;
  to: string;
  last_point_complete: boolean;
  total_kwh: number | null;
  usual_kwh: number | null;
  difference_kwh: number | null;
  max: { label: string; kwh: number } | null;
  points: ({ label: string } & Usage)[];
};

type DailyRange = Range<"day"> & { daily_average_kwh: number | null };

type DayUsage = { label: string; weekday: string; kwh: (number | null)[] };

type ThreeHourBlocks = {
  block_labels: string[];
  usual_kwh: (number | null)[];
  days: DayUsage[];
  incomplete_block_of_last_day: string | null;
};

export type Overview = {
  notice: string;
  generated_at: string;
  current_watts: number;
  today: {
    date: string;
    total_kwh: number | null;
    usual_kwh_by_now: number | null;
    difference_kwh: number | null;
    hourly: ({ hour: number; complete: boolean } & Usage)[];
  };
  yesterday: {
    date: string;
    total_kwh: number | null;
    peak: { at: string; watts: number } | null;
    memos: [];
  };
  ranges: {
    "24h": Range<"hour">;
    "7d": DailyRange & { three_hour_blocks: ThreeHourBlocks };
    "30d": DailyRange;
  };
  /** 直近 30 日の、0 時から 1 時間ごとの使用量と普段の値。label は ranges の points と同じ。 */
  hourly_by_day: (DayUsage & { usual_kwh: (number | null)[] })[];
};

// 3.325 のような丸めの境目が、浮動小数点の誤差で切り捨てに落ちないよう、わずかに足す。
const roundKwh = (kwh: number): number => Math.round(kwh * 100 + 1e-6) / 100;
const roundUsage = (kwh: number | null): number | null => (kwh === null ? null : roundKwh(kwh));
const difference = (total: number | null, usual: number | null): number | null =>
  total === null || usual === null ? null : roundKwh(total - usual);
const sumOrNull = (values: (number | null)[]): number | null =>
  values.reduce((sum, value) => (sum === null || value === null ? null : sum + value), 0);

/** 境目の計測が抜けても、前後の計測がこの時間内にそろえば間を時間で按分する。 */
const MAX_ESTIMATED_GAP_MS = 3 * HOUR_MS;

const BLOCK_HOURS = 3;
const BLOCK_STARTS = [0, 3, 6, 9, 12, 15, 18, 21];
const blockLabel = (hour: number): string => `${hour}–${hour + BLOCK_HOURS}時`;

export function buildOverview({ latest, peak, marks }: Snapshot): Overview {
  const now = latest.time;
  const today = startOfJstDay(now);

  // 先頭からの累計使用量 (kWh)。一周と欠測をここで吸収し、以後の期間計算は引き算だけにする。
  let previous = null;
  let used = 0;
  const usedAtMark: (number | null)[] = [];
  for (const reading of marks.readings) {
    if (reading && previous) used += sampleDeltaKwh(previous, reading);
    usedAtMark.push(reading && used);
    previous = reading ?? previous;
  }
  const usedNow = previous ? used + sampleDeltaKwh(previous, latest) : 0;
  const usedAt = (time: number): number | null =>
    time >= now ? usedNow : (usedAtMark[(time - marks.from) / HOUR_MS] ?? null);

  const span = (from: number, to: number): number | null => {
    const first = usedAt(from);
    const last = usedAt(to);
    return first === null || last === null ? null : last - first;
  };

  // 日と期間の合計に使う。境目の短い抜けは按分し、長い抜けは欠測のままにする。
  const estimateAt = (time: number): number | null => {
    const exact = usedAt(time);
    if (exact !== null) return exact;
    let before = time - HOUR_MS;
    while (usedAt(before) === null && before > time - MAX_ESTIMATED_GAP_MS) before -= HOUR_MS;
    let after = Math.min(time + HOUR_MS, now);
    while (usedAt(after) === null) after = Math.min(after + HOUR_MS, now);
    const from = usedAt(before);
    const to = usedAt(after);
    if (from === null || to === null || after - before > MAX_ESTIMATED_GAP_MS) return null;
    return from + ((to - from) * (time - before)) / (after - before);
  };
  const totalBetween = (from: number, to: number): number | null => {
    const first = estimateAt(from);
    const last = estimateAt(to);
    return first === null || last === null ? null : last - first;
  };

  // marks の各時刻から 1 時間の使用量。普段の値は 30 日分を求めるので、ここで 1 回だけ計算する。
  const usedInHour = usedAtMark.map((_, index) => {
    const start = marks.from + index * HOUR_MS;
    return span(start, start + HOUR_MS);
  });

  /** day の直前 14 日間の、JST の時刻ごとの平均。計測がない時刻は null。 */
  const baseline = (day: number): (number | null)[] => {
    const firstHour = (day - marks.from) / HOUR_MS;
    return Array.from({ length: 24 }, (_, hour) => {
      let sum = 0;
      let count = 0;
      for (let ago = 1; ago <= BASELINE_DAYS; ago++) {
        const usage = usedInHour[firstHour + hour - ago * 24];
        if (usage !== null) {
          sum += usage;
          count++;
        }
      }
      return count ? sum / count : null;
    });
  };
  const baselines = new Map<number, (number | null)[]>();
  const usualOn = (day: number): (number | null)[] => {
    const known = baselines.get(day) ?? baseline(day);
    baselines.set(day, known);
    return known;
  };

  const usualIn = (from: number, to: number): number | null => {
    const hours = [];
    for (let time = from; time < Math.min(to, now); time += HOUR_MS) {
      const usual = usualOn(startOfJstDay(time))[jstCalendar(time).getUTCHours()];
      hours.push(usual === null ? null : usual * Math.min(1, (now - time) / HOUR_MS));
    }
    return sumOrNull(hours);
  };

  function range<Unit extends "hour" | "day">(title: string, unit: Unit, count: number) {
    const size = unit === "hour" ? HOUR_MS : DAY_MS;
    const end = Math.ceil((now + JST_OFFSET_MS) / size) * size - JST_OFFSET_MS;
    const from = end - count * size;
    const points = Array.from({ length: count }, (_, index) => {
      const start = from + index * size;
      const date = jstCalendar(start);
      return {
        label:
          unit === "hour"
            ? `${date.getUTCHours()}時`
            : `${date.getUTCMonth() + 1}/${date.getUTCDate()}`,
        kwh: unit === "hour" ? span(start, start + size) : totalBetween(start, start + size),
        usual_kwh: usualIn(start, start + size),
        complete: start + size <= now,
      };
    });

    let max: Range<Unit>["max"] = null;
    let completedTotal = 0;
    let completedCount = 0;
    for (const { label, kwh, complete } of points) {
      if (!complete || kwh === null) continue;
      completedTotal += kwh;
      completedCount++;
      if (max === null || kwh > max.kwh) max = { label, kwh };
    }

    const total = roundUsage(totalBetween(from, end));
    const usual = roundUsage(sumOrNull(points.map(({ usual_kwh }) => usual_kwh)));
    const out: Range<Unit> = {
      title,
      unit,
      from: toJstTimestamp(from),
      to: toJstTimestamp(now),
      last_point_complete: end === now,
      total_kwh: total,
      usual_kwh: usual,
      difference_kwh: difference(total, usual),
      max: max && { label: max.label, kwh: roundKwh(max.kwh) },
      points: points.map(({ label, kwh, usual_kwh }) => ({
        label,
        kwh: roundUsage(kwh),
        usual_kwh: roundUsage(usual_kwh),
      })),
    };
    const daily_average_kwh = completedCount ? roundKwh(completedTotal / completedCount) : null;
    return { out, daily_average_kwh, from };
  }

  const last24Hours = range("直近24時間", "hour", 24);
  const last7Days = range("直近7日", "day", 7);
  const last30Days = range("直近30日", "day", LONG_RANGE_DAYS);

  /** 1 日を blockHours 時間ごとに区切った使用量。まだ来ていない区間は null。 */
  const usageByDay = (
    { out, from }: { out: Range<"day">; from: number },
    blockHours: number,
  ): DayUsage[] =>
    out.points.map(({ label }, index) => {
      const day = from + index * DAY_MS;
      return {
        label,
        weekday: "日月火水木金土"[jstCalendar(day).getUTCDay()],
        kwh: Array.from({ length: 24 / blockHours }, (_, block) => {
          const start = day + block * blockHours * HOUR_MS;
          return start < now ? roundUsage(span(start, start + blockHours * HOUR_MS)) : null;
        }),
      };
    });

  const hourly = [];
  for (let start = today; start < now; start += HOUR_MS) {
    hourly.push({
      hour: hourly.length,
      kwh: roundUsage(span(start, start + HOUR_MS)),
      usual_kwh: roundUsage(usualIn(start, start + HOUR_MS)),
      complete: start + HOUR_MS <= now,
    });
  }
  const todayTotal = roundUsage(totalBetween(today, now));
  const todayUsual = roundUsage(usualIn(today, now));
  const inProgressBlock = BLOCK_STARTS.find((hour) => {
    const start = today + hour * HOUR_MS;
    return start < now && now < start + BLOCK_HOURS * HOUR_MS;
  });
  /** 直近 7 日それぞれの普段の値を、時刻ごとに平均する。 */
  const usualThisWeek = Array.from({ length: 24 }, (_, hour) => {
    const sum = sumOrNull(
      last7Days.out.points.map((_, index) => usualOn(last7Days.from + index * DAY_MS)[hour]),
    );
    return sum === null ? null : sum / last7Days.out.points.length;
  });
  const threeHourBlocks: ThreeHourBlocks = {
    block_labels: BLOCK_STARTS.map(blockLabel),
    usual_kwh: BLOCK_STARTS.map((hour) =>
      roundUsage(sumOrNull(usualThisWeek.slice(hour, hour + BLOCK_HOURS))),
    ),
    days: usageByDay(last7Days, BLOCK_HOURS),
    incomplete_block_of_last_day:
      inProgressBlock === undefined ? null : blockLabel(inProgressBlock),
  };

  return {
    notice: "自宅の実測値。usual は、それぞれの日の直前14日間の同じ時刻の平均。null は欠測。",
    generated_at: toJstTimestamp(now),
    current_watts: latest.watts,
    today: {
      date: todayJstDateString(new Date(now)),
      total_kwh: todayTotal,
      usual_kwh_by_now: todayUsual,
      difference_kwh: difference(todayTotal, todayUsual),
      hourly,
    },
    yesterday: {
      date: previousJstDate(new Date(now)),
      total_kwh: roundUsage(totalBetween(today - DAY_MS, today)),
      peak: peak && { at: toJstTimestamp(peak.time), watts: peak.watts },
      memos: [],
    },
    ranges: {
      "24h": last24Hours.out,
      "7d": {
        ...last7Days.out,
        daily_average_kwh: last7Days.daily_average_kwh,
        three_hour_blocks: threeHourBlocks,
      },
      "30d": { ...last30Days.out, daily_average_kwh: last30Days.daily_average_kwh },
    },
    hourly_by_day: usageByDay(last30Days, 1).map((day, index) => ({
      ...day,
      usual_kwh: usualOn(last30Days.from + index * DAY_MS).map(roundUsage),
    })),
  };
}
