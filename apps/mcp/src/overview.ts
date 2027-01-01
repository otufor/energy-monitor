import {
  periodConsumptionKwh,
  previousJstDate,
  sampleDeltaKwh,
  todayJstDateString,
} from "@energy-monitor/types";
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
  total_kwh: number;
  usual_kwh: number | null;
  difference_kwh: number | null;
  max: { label: string; kwh: number } | null;
  points: ({ label: string } & Usage)[];
};

type DailyRange = Range<"day"> & { daily_average_kwh: number | null };

type ThreeHourBlocks = {
  block_labels: string[];
  usual_kwh: (number | null)[];
  days: { label: string; weekday: string; kwh: (number | null)[] }[];
  incomplete_block_of_last_day: string | null;
};

export type Overview = {
  notice: string;
  generated_at: string;
  current_watts: number;
  today: {
    date: string;
    total_kwh: number;
    usual_kwh_by_now: number | null;
    difference_kwh: number | null;
    hourly: ({ hour: number; complete: boolean } & Usage)[];
  };
  yesterday: {
    date: string;
    total_kwh: number;
    peak: { at: string; watts: number } | null;
    memos: [];
  };
  ranges: {
    "24h": Range<"hour">;
    "7d": DailyRange & { three_hour_blocks: ThreeHourBlocks };
    "30d": DailyRange;
  };
};

// 3.325 のような丸めの境目から浮動小数点の誤差を除く。
const roundKwh = (kwh: number): number => Math.round(Number((kwh * 100).toFixed(6))) / 100;
const roundUsage = (kwh: number | null): number | null => (kwh === null ? null : roundKwh(kwh));
const difference = (total: number, usual: number | null): number | null =>
  usual === null ? null : roundKwh(total - usual);

const BLOCK_HOURS = 3;
const BLOCK_STARTS = [0, 3, 6, 9, 12, 15, 18, 21];
const blockLabel = (hour: number): string => `${hour}–${hour + BLOCK_HOURS}時`;

export function buildOverview({ latest, peak, marks }: Snapshot): Overview {
  const now = latest.time;
  const today = startOfJstDay(now);
  const markAt = (time: number) => (time === now ? latest : (marks.get(time) ?? null));

  const span = (from: number, to: number): number | null => {
    const end = Math.min(to, now);
    const first = markAt(from);
    const last = markAt(end);
    if (!first || !last) return null;
    if (from === end) return 0;

    // 途中の欠測は飛ばして、前後の積算値の差から使用量を求める。
    const samples = [first];
    for (let time = from + HOUR_MS; time < end; time += HOUR_MS) {
      const sample = markAt(time);
      if (sample) samples.push(sample);
    }
    samples.push(last);
    return periodConsumptionKwh(samples);
  };

  const hourlyKwh = new Map<number, number | null>();
  const baseline = (before: number): number[] | null => {
    let hasBaseline = false;
    const averages = Array.from({ length: 24 }, (_, hour) => {
      let sum = 0;
      let count = 0;
      for (let day = 1; day <= BASELINE_DAYS; day++) {
        const time = before - day * DAY_MS + hour * HOUR_MS;
        let usage = hourlyKwh.get(time);
        if (usage === undefined) {
          const first = markAt(time);
          const last = markAt(time + HOUR_MS);
          usage = first && last ? sampleDeltaKwh(first, last) : null;
          hourlyKwh.set(time, usage);
        }
        if (usage !== null) {
          sum += usage;
          count++;
        }
      }
      if (count === 0) return 0;
      hasBaseline = true;
      return sum / count;
    });
    return hasBaseline ? averages : null;
  };

  const usualIn = (base: number[] | null, from: number, to: number): number | null => {
    if (base === null) return null;
    let sum = 0;
    for (let time = from; time < Math.min(to, now); time += HOUR_MS) {
      const hour = jstCalendar(time).getUTCHours();
      sum += base[hour] * Math.min(1, (now - time) / HOUR_MS);
    }
    return sum;
  };

  function range<Unit extends "hour" | "day">(title: string, unit: Unit, count: number) {
    const size = unit === "hour" ? HOUR_MS : DAY_MS;
    const end = Math.ceil((now + JST_OFFSET_MS) / size) * size - JST_OFFSET_MS;
    const from = end - count * size;
    const base = baseline(startOfJstDay(from));
    const points = Array.from({ length: count }, (_, index) => {
      const start = from + index * size;
      const date = jstCalendar(start);
      return {
        label:
          unit === "hour"
            ? `${date.getUTCHours()}時`
            : `${date.getUTCMonth() + 1}/${date.getUTCDate()}`,
        kwh: span(start, start + size),
        usual_kwh: usualIn(base, start, start + size),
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

    const total = roundKwh(
      span(from, end) ?? points.reduce((sum, point) => sum + (point.kwh ?? 0), 0),
    );
    const usual =
      base === null
        ? null
        : roundKwh(points.reduce((sum, point) => sum + (point.usual_kwh ?? 0), 0));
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
    return { out, daily_average_kwh, from, base };
  }

  const last24Hours = range("直近24時間", "hour", 24);
  const last7Days = range("直近7日", "day", 7);
  const last30Days = range("直近30日", "day", LONG_RANGE_DAYS);

  const todayBase = baseline(today);
  const hourly = [];
  for (let start = today; start < now; start += HOUR_MS) {
    hourly.push({
      hour: hourly.length,
      kwh: roundUsage(span(start, start + HOUR_MS)),
      usual_kwh: roundUsage(usualIn(todayBase, start, start + HOUR_MS)),
      complete: start + HOUR_MS <= now,
    });
  }
  const todayTotal = roundKwh(span(today, now) ?? 0);
  const todayUsual = roundUsage(usualIn(todayBase, today, now));
  const inProgressBlock = BLOCK_STARTS.find((hour) => {
    const start = today + hour * HOUR_MS;
    return start < now && now < start + BLOCK_HOURS * HOUR_MS;
  });
  const weekBase = last7Days.base;
  const threeHourBlocks: ThreeHourBlocks = {
    block_labels: BLOCK_STARTS.map(blockLabel),
    usual_kwh: BLOCK_STARTS.map((hour) =>
      weekBase === null
        ? null
        : roundKwh(weekBase.slice(hour, hour + BLOCK_HOURS).reduce((sum, usage) => sum + usage, 0)),
    ),
    days: last7Days.out.points.map(({ label }, index) => {
      const day = last7Days.from + index * DAY_MS;
      return {
        label,
        weekday: "日月火水木金土"[jstCalendar(day).getUTCDay()],
        kwh: BLOCK_STARTS.map((hour) => {
          const start = day + hour * HOUR_MS;
          return start < now ? roundUsage(span(start, start + BLOCK_HOURS * HOUR_MS)) : null;
        }),
      };
    }),
    incomplete_block_of_last_day:
      inProgressBlock === undefined ? null : blockLabel(inProgressBlock),
  };

  return {
    notice: "自宅の実測値。usual は、その期間が始まる直前28日間の同じ時刻の平均。null は欠測。",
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
      total_kwh: roundKwh(span(today - DAY_MS, today) ?? 0),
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
  };
}
