import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { todayJstDateString } from "@energy-monitor/types";
import { PowerChart } from "./components/PowerChart";
import { DailySummary } from "./components/DailySummary";

const queryClient = new QueryClient();

function Dashboard() {
  const [y, m, d] = todayJstDateString().split("-");
  return (
    <div className="min-h-screen bg-gray-50 p-4 md:p-8">
      <header className="mb-6">
        <h1 className="text-2xl font-bold text-gray-800">消費電力モニター</h1>
        <p className="text-sm text-gray-500 mt-1">{`${y}年${m}月${d}日`}</p>
      </header>

      <div className="max-w-5xl mx-auto space-y-6">
        <DailySummary />
        <PowerChart />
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
