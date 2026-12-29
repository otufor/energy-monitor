// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import "./test/setup";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { mockPowerLogs } from "./test/mocks";
import type { PowerLog } from "@energy-monitor/types";

vi.mock("./hooks/usePowerData", () => ({
  useRecentPower: vi.fn(),
  usePowerRange: vi.fn(),
  useMonitorConfig: vi.fn(),
}));

vi.mock("recharts", () => ({
  AreaChart: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="area-chart">{children}</div>
  ),
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CartesianGrid: () => null,
  useYAxisScale: () => undefined,
  useYAxisInverseScale: () => undefined,
  usePlotArea: () => undefined,
}));

import { useRecentPower, usePowerRange, useMonitorConfig } from "./hooks/usePowerData";

const weekLogs: PowerLog[] = [
  { ts: "2025-01-01T00:00:00Z", watts: 500, ampere: 2, cum_raw: 1000, cum_kwh: 100 },
  { ts: "2025-01-07T00:00:00Z", watts: 4100, ampere: 18, cum_raw: 2000, cum_kwh: 200 },
];

describe("Dashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(usePowerRange).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
    } as ReturnType<typeof usePowerRange>);
    vi.mocked(useMonitorConfig).mockReturnValue({
      data: { alert_threshold_watts: 3000 },
    } as ReturnType<typeof useMonitorConfig>);
    vi.mocked(useRecentPower).mockImplementation((minutes = 60) => {
      const data = minutes >= 10_080 ? weekLogs : mockPowerLogs;
      return { data, isLoading: false, isError: false } as ReturnType<typeof useRecentPower>;
    });
  });

  it("期間ボタンを変えるとピーク電力もその期間で再計算する", async () => {
    render(<App />);

    expect(screen.getByText("2800 W")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "1週間" }));

    expect(screen.getByText("瞬時電力（直近1週間）")).toBeInTheDocument();
    expect(screen.getByText("4100 W")).toBeInTheDocument();
  });
});
