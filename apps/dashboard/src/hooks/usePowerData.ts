import { useQuery } from "@tanstack/react-query";
import type { PowerLog, DailySummary, MonitorConfig } from "@energy-monitor/types";

const API = import.meta.env.VITE_WORKERS_API_URL ?? "";
const API_KEY = import.meta.env.VITE_API_KEY ?? "";

const DAY_MINUTES = 1_440;
const WEEK_MINUTES = 10_080;

/** X-Api-Key ヘッダーを付与してフェッチし、非 2xx の場合は Error をスローする */
const apiFetch = (url: string) =>
  fetch(url, { headers: API_KEY ? { "X-Api-Key": API_KEY } : undefined }).then((r) => {
    if (!r.ok) throw new Error(`API error: ${r.status}`);
    return r.json();
  });

const staleTimeForMinutes = (minutes: number) => (minutes >= WEEK_MINUTES ? 5 * 60_000 : 15_000);

const refetchIntervalFor = (minutes: number, autoRefresh: boolean) => {
  if (!autoRefresh) return false;
  // 1 日以上はバケットが粗いので 60 秒間隔で全期間を再スキャンしない
  return minutes >= DAY_MINUTES ? 5 * 60_000 : 60_000;
};

/** 直近 N 分間の電力ログを取得する。autoRefresh が true の場合は期間に応じて再取得する */
export const useRecentPower = (minutes = 60, autoRefresh = false, enabled = true) =>
  useQuery<PowerLog[]>({
    queryKey: ["power", "recent", minutes],
    queryFn: () => apiFetch(`${API}/api/power/recent?minutes=${minutes}`),
    enabled,
    staleTime: staleTimeForMinutes(minutes),
    refetchInterval: refetchIntervalFor(minutes, autoRefresh),
  });

/** 指定した UTC 時刻範囲の電力ログを取得する */
export const usePowerRange = (from: string, to: string, enabled = true) => {
  const spanMinutes = (Date.parse(to) - Date.parse(from)) / 60_000;
  return useQuery<PowerLog[]>({
    queryKey: ["power", "range", from, to],
    queryFn: () =>
      apiFetch(
        `${API}/api/power/range?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
    enabled,
    staleTime: Number.isFinite(spanMinutes) ? staleTimeForMinutes(spanMinutes) : 15_000,
  });
};

/** 指定した日付（YYYY-MM-DD）の日次サマリーを取得する */
export const useDailySummary = (date: string) =>
  useQuery<DailySummary>({
    queryKey: ["summary", date],
    queryFn: () => apiFetch(`${API}/api/summary/${date}`),
  });

/** 直近 N 分間のサマリー。期間選択のライブ表示で使う */
export const useRecentSummary = (minutes: number, enabled = true) =>
  useQuery<DailySummary>({
    queryKey: ["summary", "recent", minutes],
    queryFn: () => apiFetch(`${API}/api/summary/recent?minutes=${minutes}`),
    enabled,
    staleTime: staleTimeForMinutes(minutes),
    placeholderData: (prev) => prev,
  });

/** 指定した UTC 時刻範囲のサマリー */
export const useRangeSummary = (from: string, to: string, enabled = true) => {
  const spanMinutes = (Date.parse(to) - Date.parse(from)) / 60_000;
  return useQuery<DailySummary>({
    queryKey: ["summary", "range", from, to],
    queryFn: () =>
      apiFetch(
        `${API}/api/summary/range?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
    enabled,
    staleTime: Number.isFinite(spanMinutes) ? staleTimeForMinutes(spanMinutes) : 15_000,
    placeholderData: (prev) => prev,
  });
};

/** collector と同じ高負荷閾値 */
export const useMonitorConfig = () =>
  useQuery<MonitorConfig>({
    queryKey: ["config"],
    queryFn: () => apiFetch(`${API}/api/config`),
    staleTime: 60_000,
  });
