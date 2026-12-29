import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { todayJstDateString } from "@energy-monitor/types";
import { PowerChart } from "./components/PowerChart";
import { DailySummary } from "./components/DailySummary";
import { createChartWindow, type ChartWindow } from "./chartWindow";

const isClientError = (error: Error) => {
  const status = Number(/API error: (\d+)/.exec(error.message)?.[1]);
  return Number.isFinite(status) && status < 500;
};

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) => {
        if (error instanceof Error && isClientError(error)) return false;
        return count < 5;
      },
      retryDelay: (count) => Math.min(500 * 2 ** count, 8_000),
    },
  },
});

function Dashboard() {
  const [chartWin, setChartWin] = useState<ChartWindow>(createChartWindow);
  const [y, m, d] = todayJstDateString().split("-");
  return (
    <div className="min-h-screen bg-gray-50 p-4 md:p-8">
      <header className="mb-6">
        <h1 className="text-2xl font-bold text-gray-800">消費電力モニター</h1>
        <p className="text-sm text-gray-500 mt-1">{`${y}年${m}月${d}日`}</p>
      </header>

      <div className="max-w-5xl mx-auto space-y-6">
        <DailySummary chartWin={chartWin} />
        <PowerChart chartWin={chartWin} setChartWin={setChartWin} />
      </div>
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Dashboard />
    </QueryClientProvider>
  );
}
