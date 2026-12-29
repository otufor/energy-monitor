import type { DailySummary, PowerLog } from "./models";
import { peakWatts } from "./peak";

/**
 * 積算値が maxCount のどれだけ近くまで来ていたら「一周した」とみなすかの比率。
 * 有効桁数いっぱいまで進んでいた場合のみ真の巻き戻りと判定する。
 */
export const WRAP_THRESHOLD_RATIO = 0.9;

/** EPC 0xD7 未保存の履歴から桁を復元するときの下限（家庭用メーターの既定） */
export const DEFAULT_CUM_DIGITS = 6;

/** 積算値の減少をどう解釈したか */
export type CumDecrease = "none" | "wrap" | "anomaly";

export type CumSample = Pick<PowerLog, "cum_raw" | "cum_kwh">;

/**
 * 直前の積算値からの減少を分類する。
 *
 * 単に「減った」だけでは、有効桁数を使い切った正常な一周と、
 * メーター交換やデータ異常による減少とを区別できない。
 * EPC 0xD7（有効桁数）から導いた maxCount を使い、
 * 直前値が上限付近まで来ていた場合のみ巻き戻りとみなす。
 */
export function classifyCumDecrease(
  prevCumRaw: number | null,
  currentCumRaw: number,
  maxCount: number,
): CumDecrease {
  if (prevCumRaw === null || prevCumRaw <= currentCumRaw) return "none";
  return prevCumRaw >= maxCount * WRAP_THRESHOLD_RATIO ? "wrap" : "anomaly";
}

/** 生カウンタの桁数から一周の上限を復元する。履歴行に maxCount がないときに使う。 */
export function inferMaxCount(cumRaw: number): number {
  const digits = Math.max(DEFAULT_CUM_DIGITS, String(Math.abs(Math.trunc(cumRaw))).length);
  return 10 ** digits - 1;
}

const unitFrom = (sample: CumSample): number => {
  if (sample.cum_raw !== 0) return sample.cum_kwh / sample.cum_raw;
  return 0;
};

/**
 * 連続する 2 点の消費電力量 (kWh)。
 * wrap は (maxCount+1) を法とするカウンタ進み、anomaly は 0。
 */
export function sampleDeltaKwh(prev: CumSample, current: CumSample, maxCount?: number): number {
  const cap = maxCount ?? inferMaxCount(prev.cum_raw);
  const kind = classifyCumDecrease(prev.cum_raw, current.cum_raw, cap);
  if (kind === "none") return current.cum_kwh - prev.cum_kwh;
  if (kind === "anomaly") return 0;
  const unit = unitFrom(prev) || unitFrom(current);
  return (cap + 1 - prev.cum_raw + current.cum_raw) * unit;
}

/** 時系列の期間消費電力量 (kWh)。点が 1 つ以下なら 0。 */
export function periodConsumptionKwh(samples: CumSample[], maxCount?: number): number {
  let total = 0;
  for (let i = 1; i < samples.length; i++) {
    total += sampleDeltaKwh(samples[i - 1]!, samples[i]!, maxCount);
  }
  return total;
}

const roundTo = (value: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

/**
 * 期間分の power_log から DailySummary を組み立てる。
 * 行が無ければ null（呼び出し側が 404 にする）。
 * バケット行では peak に watts_max を使う。
 */
export function dailySummaryFromLogs(
  date: string,
  logs: Pick<PowerLog, "ts" | "watts" | "watts_max" | "cum_raw" | "cum_kwh">[],
  costPerKwh: number,
): DailySummary | null {
  if (logs.length === 0) return null;

  let peak = logs[0]!;
  let wattSum = 0;
  for (const row of logs) {
    wattSum += row.watts;
    if (peakWatts(row) > peakWatts(peak)) peak = row;
  }

  const total_kwh = roundTo(periodConsumptionKwh(logs), 3);
  return {
    date,
    total_kwh,
    peak_watts: peakWatts(peak),
    peak_time: peak.ts,
    avg_watts: roundTo(wattSum / logs.length, 1),
    cost_yen: Math.round(total_kwh * costPerKwh),
  };
}
