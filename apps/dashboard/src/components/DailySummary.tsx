import { useMemo } from "react";
import { dailySummaryFromLogs } from "@energy-monitor/types";
import { useRecentPower, usePowerRange } from "../hooks/usePowerData";
import { summaryQuery, type ChartWindow } from "../chartWindow";

/** apps/workers/cloudflare.config.ts の COST_PER_KWH 既定と同じ。期間サマリーのクライアント集計に使う */
const COST_PER_KWH = 30;

export const DailySummary = ({ chartWin }: { chartWin: ChartWindow }) => {
  const query = summaryQuery(chartWin);
  const live = query.kind === "recent";
  const { data: recent } = useRecentPower(chartWin.periodMinutes, false, live);
  const { data: ranged } = usePowerRange(
    query.kind === "range" ? query.from : "",
    query.kind === "range" ? query.to : "",
    !live,
  );
  const logs = live ? recent : ranged;
  const data = useMemo(
    () => (logs?.length ? dailySummaryFromLogs("period", logs, COST_PER_KWH) : undefined),
    [logs],
  );

  // Tailwind は静的解析でクラス名を収集するため、`bg-${color}-50` のように
  // 組み立てたクラスは CSS に出力されない。必ずリテラルで持つこと。
  const cards = [
    {
      label: "消費電力量",
      value: data?.total_kwh != null ? `${data.total_kwh.toFixed(2)} kWh` : "---",
      className: "bg-blue-50 border-blue-100",
    },
    {
      label: "ピーク電力",
      value: data?.peak_watts != null ? `${data.peak_watts} W` : "---",
      className: "bg-red-50 border-red-100",
    },
    {
      label: "平均電力",
      value: data?.avg_watts != null ? `${data.avg_watts} W` : "---",
      className: "bg-green-50 border-green-100",
    },
    {
      label: "電気代概算",
      value: data?.cost_yen != null ? `${data.cost_yen} 円` : "---",
      className: "bg-yellow-50 border-yellow-100",
    },
  ] as const;

  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      {cards.map(({ label, value, className }) => (
        <div key={label} className={`${className} border rounded-xl p-4`}>
          <p className="text-sm text-gray-500">{label}</p>
          <p className="text-2xl font-bold mt-1">{value}</p>
        </div>
      ))}
    </div>
  );
};
