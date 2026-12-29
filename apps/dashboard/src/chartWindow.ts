import { format } from "date-fns";

export type TimeRange = readonly [number, number];

export type ChartWindow = {
  periodMinutes: number;
  /** null = ライブ（freeRange がないとき） */
  anchorTime: number | null;
  freeRange: TimeRange | null;
};

const MINUTES_PER_DAY = 1440;

export const PERIODS = [
  { label: "30分", value: 30 },
  { label: "1時間", value: 60 },
  { label: "3時間", value: 180 },
  { label: "6時間", value: 360 },
  { label: "12時間", value: 720 },
  { label: "24時間", value: MINUTES_PER_DAY },
  { label: "1週間", value: 7 * MINUTES_PER_DAY },
  { label: "1ヶ月", value: 30 * MINUTES_PER_DAY },
] as const;

export const createChartWindow = (periodMinutes = 60): ChartWindow => ({
  periodMinutes,
  anchorTime: null,
  freeRange: null,
});

export const isFreeMode = (w: ChartWindow): boolean => w.freeRange !== null;

export const isLive = (w: ChartWindow): boolean => w.freeRange === null && w.anchorTime === null;

export const rangeQuery = (w: ChartWindow): { from: string; to: string } | null => {
  if (w.freeRange) {
    return {
      from: new Date(w.freeRange[0]).toISOString(),
      to: new Date(w.freeRange[1]).toISOString(),
    };
  }
  if (w.anchorTime !== null) {
    const from = w.anchorTime - w.periodMinutes * 60_000;
    return { from: new Date(from).toISOString(), to: new Date(w.anchorTime).toISOString() };
  }
  return null;
};

/** サマリー API 用。ライブは直近 N 分、それ以外は rangeQuery と同じ範囲 */
export const summaryQuery = (
  w: ChartWindow,
): { kind: "recent"; minutes: number } | { kind: "range"; from: string; to: string } => {
  const range = rangeQuery(w);
  return range ? { kind: "range", ...range } : { kind: "recent", minutes: w.periodMinutes };
};

export const goBack = (w: ChartWindow, now: number): ChartWindow => ({
  ...w,
  freeRange: null,
  anchorTime: (w.anchorTime ?? now) - w.periodMinutes * 60_000,
});

export const goForward = (w: ChartWindow, now: number): ChartWindow => {
  if (isLive(w) || w.anchorTime === null) return w;
  const next = w.anchorTime + w.periodMinutes * 60_000;
  return { ...w, freeRange: null, anchorTime: next >= now ? null : next };
};

export const goLive = (w: ChartWindow): ChartWindow => ({
  ...w,
  freeRange: null,
  anchorTime: null,
});

export const clearFree = (w: ChartWindow): ChartWindow => ({ ...w, freeRange: null });

export const setPeriod = (w: ChartWindow, periodMinutes: number): ChartWindow => ({
  ...w,
  periodMinutes,
  freeRange: null,
});

export const commitRange = (w: ChartWindow, range: TimeRange): ChartWindow => ({
  ...w,
  freeRange: range,
});

/** ホイール: expand=true で 1.25 倍、false で 0.8 倍。ratio はプロット幅上の位置 0..1。 */
export const zoomDomain = (domain: TimeRange, ratio: number, expand: boolean): TimeRange => {
  const factor = expand ? 1.25 : 0.8;
  const [d0, d1] = domain;
  const span = d1 - d0;
  const center = d0 + span * ratio;
  const newSpan = span * factor;
  return [center - newSpan * ratio, center + newSpan * (1 - ratio)];
};

export const panDomain = (start: TimeRange, dxPx: number, plotWidth: number): TimeRange => {
  const [d0, d1] = start;
  const dMs = -(dxPx / plotWidth) * (d1 - d0);
  return [d0 + dMs, d1 + dMs];
};

export const periodLabelOf = (periodMinutes: number): string =>
  PERIODS.find((p) => p.value === periodMinutes)?.label ?? `${periodMinutes}分`;

export const chartTitle = (w: ChartWindow): string => {
  const periodLabel = periodLabelOf(w.periodMinutes);
  if (w.freeRange) {
    return `瞬時電力（任意: ${format(w.freeRange[0], "MM/dd HH:mm")} 〜 ${format(w.freeRange[1], "MM/dd HH:mm")}）`;
  }
  if (isLive(w)) return `瞬時電力（直近${periodLabel}）`;
  const anchor = w.anchorTime!;
  const from = anchor - w.periodMinutes * 60_000;
  return `瞬時電力（${format(from, "MM/dd HH:mm")} 〜 ${format(anchor, "MM/dd HH:mm")}）`;
};
