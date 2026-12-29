import { useState, useMemo, useRef, useEffect, useCallback } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  useYAxisScale,
  useYAxisInverseScale,
  usePlotArea,
} from "recharts";
import { format } from "date-fns";
import { DEFAULT_ALERT_THRESHOLD_WATTS, peakWatts, type PowerLog } from "@energy-monitor/types";
import { useRecentPower, usePowerRange, useMonitorConfig } from "../hooks/usePowerData";
import {
  PERIODS,
  chartTitle,
  clearFree,
  commitRange,
  goBack,
  goForward,
  goLive,
  isFreeMode,
  isLive,
  panDomain,
  rangeQuery,
  setPeriod,
  zoomDomain,
  type ChartWindow,
  type TimeRange,
} from "../chartWindow";

/** プロット領域を Recharts から取得できるまでのあいだ仮定する Y 軸幅 (px) */
const FALLBACK_Y_AXIS_WIDTH = 60;

export const PowerChart = ({
  chartWin,
  setChartWin,
}: {
  chartWin: ChartWindow;
  setChartWin: React.Dispatch<React.SetStateAction<ChartWindow>>;
}) => {
  const [viewDomain, setViewDomain] = useState<TimeRange | null>(null);
  const dragRef = useRef<{ startX: number; startDomain: TimeRange } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [thresholdOverride, setThresholdOverride] = useState<number | null>(null);
  const [thresholdDragging, setThresholdDragging] = useState(false);
  const yInverseScaleRef = useRef<((px: number) => unknown) | null>(null);
  const chartWrapperRef = useRef<HTMLDivElement>(null);

  const { data: config } = useMonitorConfig();
  const threshold =
    thresholdOverride ?? config?.alert_threshold_watts ?? DEFAULT_ALERT_THRESHOLD_WATTS;

  const live = isLive(chartWin);
  const free = isFreeMode(chartWin);
  const query = rangeQuery(chartWin);

  const {
    data: recentData,
    isLoading: recentLoading,
    isError: recentError,
  } = useRecentPower(chartWin.periodMinutes, autoRefresh && live, live);
  const {
    data: rangeData,
    isLoading: rangeLoading,
    isError: rangeError,
  } = usePowerRange(query?.from ?? "", query?.to ?? "", !live);

  const data = live ? recentData : rangeData;
  const isLoading = live ? recentLoading : rangeLoading;
  const isError = live ? recentError : rangeError;

  // 再描画で参照が変わると ChartBody のホイール effect が張り直され、確定待ちのタイマーが消える
  const handleCommitRange = useCallback(
    (range: TimeRange) => {
      setChartWin((w) => commitRange(w, range));
      setViewDomain(null);
    },
    [setChartWin],
  );

  const title = useMemo(() => chartTitle(chartWin), [chartWin]);
  const chartData = useMemo(
    () =>
      (data ?? []).map((d: PowerLog) => ({
        tsMs: new Date(d.ts.replace(" ", "T") + "Z").getTime(),
        wattsPlot: peakWatts(d),
      })),
    [data],
  );

  return (
    <div className="bg-white rounded-xl p-4 shadow">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-sm text-gray-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="w-3.5 h-3.5"
            />
            自動更新
          </label>
          <div className="flex items-center gap-1">
            <button
              onClick={() => {
                setViewDomain(null);
                setChartWin((w) => goBack(w, Date.now()));
              }}
              className="px-2 py-1 text-sm rounded border hover:bg-gray-50 active:bg-gray-100"
            >
              ← 前
            </button>
            <button
              onClick={() => {
                setViewDomain(null);
                setChartWin((w) => goForward(w, Date.now()));
              }}
              disabled={live}
              className="px-2 py-1 text-sm rounded border hover:bg-gray-50 active:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"
            >
              次 →
            </button>
            <button
              onClick={() => {
                setViewDomain(null);
                setChartWin(goLive);
              }}
              disabled={live}
              className="px-2 py-1 text-sm rounded border bg-blue-50 text-blue-600 hover:bg-blue-100 disabled:opacity-30 disabled:cursor-not-allowed"
            >
              現在
            </button>
            <button
              onClick={() => {
                setViewDomain(null);
                setChartWin(clearFree);
              }}
              disabled={!free && viewDomain === null}
              className="px-2 py-1 text-sm rounded border hover:bg-gray-50 active:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"
            >
              範囲リセット
            </button>
          </div>
        </div>
      </div>

      <div className="flex gap-1 mb-4 flex-wrap">
        {PERIODS.map(({ label, value }) => (
          <button
            key={value}
            onClick={() => {
              setViewDomain(null);
              setChartWin((w) => setPeriod(w, value));
            }}
            className={`px-2 py-1 text-xs rounded border transition-colors ${
              !free && chartWin.periodMinutes === value
                ? "bg-red-500 text-white border-red-500"
                : "hover:bg-gray-50"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="animate-pulse h-64 bg-gray-100 rounded-xl" />
      ) : isError || !data ? (
        <div className="h-64 flex items-center justify-center text-gray-400 text-sm">
          データを取得できませんでした
        </div>
      ) : data.length === 0 ? (
        <div className="h-64 flex items-center justify-center text-gray-400 text-sm">
          この期間の計測データがありません
        </div>
      ) : (
        <ChartBody
          chartData={chartData}
          periodMinutes={chartWin.periodMinutes}
          freeRange={chartWin.freeRange}
          viewDomain={viewDomain}
          setViewDomain={setViewDomain}
          onCommitRange={handleCommitRange}
          isDragging={isDragging}
          setIsDragging={setIsDragging}
          threshold={threshold}
          setThreshold={setThresholdOverride}
          thresholdDragging={thresholdDragging}
          setThresholdDragging={setThresholdDragging}
          yInverseScaleRef={yInverseScaleRef}
          chartWrapperRef={chartWrapperRef}
          dragRef={dragRef}
        />
      )}
    </div>
  );
};

type ChartPoint = {
  tsMs: number;
  wattsPlot: number;
};

type ChartBodyProps = {
  chartData: ChartPoint[];
  periodMinutes: number;
  freeRange: TimeRange | null;
  viewDomain: TimeRange | null;
  setViewDomain: (d: TimeRange | null) => void;
  onCommitRange: (d: TimeRange) => void;
  isDragging: boolean;
  setIsDragging: (v: boolean) => void;
  threshold: number;
  setThreshold: (v: number) => void;
  thresholdDragging: boolean;
  setThresholdDragging: (v: boolean) => void;
  yInverseScaleRef: React.RefObject<((px: number) => unknown) | null>;
  chartWrapperRef: React.RefObject<HTMLDivElement | null>;
  dragRef: React.RefObject<{ startX: number; startDomain: TimeRange } | null>;
};

const ChartBody = ({
  chartData,
  periodMinutes,
  freeRange,
  viewDomain,
  setViewDomain,
  onCommitRange,
  isDragging,
  setIsDragging,
  threshold,
  setThreshold,
  thresholdDragging,
  setThresholdDragging,
  yInverseScaleRef,
  chartWrapperRef,
  dragRef,
}: ChartBodyProps) => {
  const currentDomain = useCallback((): TimeRange => {
    if (viewDomain) return viewDomain;
    if (freeRange) return freeRange;
    if (chartData.length > 0) return [chartData[0].tsMs, chartData[chartData.length - 1].tsMs];
    return [Date.now() - periodMinutes * 60_000, Date.now()];
  }, [viewDomain, freeRange, chartData, periodMinutes]);

  const plotAreaRef = useRef<{ x: number; width: number } | null>(null);

  const getPlotArea = useCallback((): { x: number; width: number } => {
    if (plotAreaRef.current) return plotAreaRef.current;
    const el = chartWrapperRef.current;
    const width = el ? el.getBoundingClientRect().width - FALLBACK_Y_AXIS_WIDTH : 600;
    return { x: FALLBACK_Y_AXIS_WIDTH, width };
  }, [chartWrapperRef]);

  const currentDomainRef = useRef(currentDomain);
  useEffect(() => {
    currentDomainRef.current = currentDomain;
  }, [currentDomain]);

  const wheelCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelWheelCommit = useCallback(() => {
    if (wheelCommitTimerRef.current !== null) clearTimeout(wheelCommitTimerRef.current);
    wheelCommitTimerRef.current = null;
  }, []);

  // リセットや期間変更で表示範囲が破棄されたら、確定待ちのズームも捨てる
  useEffect(() => {
    if (viewDomain === null) cancelWheelCommit();
  }, [viewDomain, cancelWheelCommit]);

  useEffect(() => {
    const el = chartWrapperRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const domain = currentDomainRef.current();
      const rect = el.getBoundingClientRect();
      const { x: plotX, width: plotWidth } = getPlotArea();
      const plotLeft = rect.left + plotX;
      const ratio = Math.max(0, Math.min(1, (e.clientX - plotLeft) / plotWidth));
      const newDomain = zoomDomain(domain, ratio, e.deltaY > 0);
      currentDomainRef.current = () => newDomain; // 再描画前に届く次のホイールも、この範囲から拡大する
      setViewDomain(newDomain);
      cancelWheelCommit();
      wheelCommitTimerRef.current = setTimeout(() => {
        onCommitRange(newDomain);
        wheelCommitTimerRef.current = null;
      }, 300);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      cancelWheelCommit();
    };
  }, [getPlotArea, chartWrapperRef, onCommitRange, setViewDomain, cancelWheelCommit]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current) return;
      const dx = e.clientX - dragRef.current.startX;
      if (Math.abs(dx) < 3 && !isDragging) return;
      cancelWheelCommit(); // ドラッグの終了時に確定する
      setIsDragging(true);
      setViewDomain(panDomain(dragRef.current.startDomain, dx, getPlotArea().width));
    };
    const onUp = () => {
      if (isDragging) onCommitRange(currentDomain());
      dragRef.current = null;
      setIsDragging(false);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [
    isDragging,
    currentDomain,
    getPlotArea,
    dragRef,
    onCommitRange,
    setViewDomain,
    setIsDragging,
    cancelWheelCommit,
  ]);

  useEffect(() => {
    if (!thresholdDragging) return;
    const onMove = (e: MouseEvent) => {
      const yInverseScale = yInverseScaleRef.current;
      const wrapper = chartWrapperRef.current;
      if (!yInverseScale || !wrapper) return;
      const rect = wrapper.getBoundingClientRect();
      const pixelY = e.clientY - rect.top;
      const val = Math.max(0, Math.round(yInverseScale(pixelY) as number));
      setThreshold(val);
    };
    const onUp = () => setThresholdDragging(false);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [thresholdDragging, yInverseScaleRef, chartWrapperRef, setThreshold, setThresholdDragging]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || thresholdDragging) return;
    dragRef.current = { startX: e.clientX, startDomain: currentDomain() };
  };

  const xDomain = viewDomain ?? freeRange ?? (["dataMin", "dataMax"] as const);

  return (
    <div
      ref={chartWrapperRef}
      onMouseDown={handleMouseDown}
      style={{
        cursor: thresholdDragging ? "ns-resize" : isDragging ? "grabbing" : "default",
        userSelect: "none",
      }}
    >
      <ResponsiveContainer width="100%" height={250}>
        <AreaChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
          <XAxis
            dataKey="tsMs"
            type="number"
            scale="time"
            domain={xDomain}
            tickFormatter={(v) =>
              format(
                new Date(v as number),
                periodMinutes >= 10_080 ? "MM/dd" : periodMinutes >= 1440 ? "MM/dd HH:mm" : "HH:mm",
              )
            }
            tick={{ fontSize: 12 }}
          />
          <YAxis unit="W" tick={{ fontSize: 12 }} />
          <Tooltip
            labelFormatter={(v) => format(new Date(v as number), "MM/dd HH:mm:ss")}
            formatter={((v: number) => `${v} W`) as never}
            active={isDragging ? false : undefined}
          />
          <Area
            type="linear"
            dataKey="wattsPlot"
            name="瞬時電力"
            stroke="#e74c3c"
            fill="#e74c3c"
            fillOpacity={0.15}
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
          <ThresholdLineInner
            threshold={threshold}
            setThresholdDragging={setThresholdDragging}
            yInverseScaleRef={yInverseScaleRef}
            plotAreaRef={plotAreaRef}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};

type ThresholdLineInnerProps = {
  threshold: number;
  setThresholdDragging: (v: boolean) => void;
  yInverseScaleRef: React.RefObject<((px: number) => unknown) | null>;
  plotAreaRef: React.RefObject<{ x: number; width: number } | null>;
};

const ThresholdLineInner = ({
  threshold,
  setThresholdDragging,
  yInverseScaleRef,
  plotAreaRef,
}: ThresholdLineInnerProps) => {
  const yScale = useYAxisScale();
  const yInverseScale = useYAxisInverseScale();
  const plotArea = usePlotArea();

  useEffect(() => {
    if (yInverseScale) yInverseScaleRef.current = yInverseScale as (px: number) => unknown;
    if (plotArea) plotAreaRef.current = { x: plotArea.x, width: plotArea.width };
  }, [yInverseScale, yInverseScaleRef, plotArea, plotAreaRef]);

  if (!yScale || !plotArea) return null;

  const y = yScale(threshold);
  if (y === undefined || isNaN(y)) return null;

  const x1 = plotArea.x;
  const x2 = plotArea.x + plotArea.width;

  return (
    <g>
      <line x1={x1} y1={y} x2={x2} y2={y} stroke="#f39c12" strokeWidth={2} strokeDasharray="6 3" />
      <text x={x2 - 4} y={y - 4} textAnchor="end" fontSize={11} fill="#f39c12">
        {threshold}W
      </text>
      <rect
        x={x1}
        y={y - 8}
        width={plotArea.width}
        height={16}
        fill="transparent"
        style={{ cursor: "ns-resize" }}
        onMouseDown={(e) => {
          e.stopPropagation();
          setThresholdDragging(true);
        }}
      />
    </g>
  );
};
