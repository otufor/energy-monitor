// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import "../../test/setup";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DailySummary } from "../DailySummary";
import { mockPowerLogs } from "../../test/mocks";
import { commitRange, createChartWindow } from "../../chartWindow";

vi.mock("../../hooks/usePowerData", () => ({
  useRecentPower: vi.fn(),
  usePowerRange: vi.fn(),
}));

import { useRecentPower, usePowerRange } from "../../hooks/usePowerData";

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

const idleRange = { data: undefined, isLoading: false } as ReturnType<typeof usePowerRange>;
const idleRecent = { data: undefined, isLoading: true } as ReturnType<typeof useRecentPower>;

describe("DailySummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(usePowerRange).mockReturnValue(idleRange);
  });

  it("データ取得中は --- を表示する", () => {
    vi.mocked(useRecentPower).mockReturnValue(idleRecent);

    render(<DailySummary chartWin={createChartWindow()} />, { wrapper });

    expect(screen.getAllByText("---")).toHaveLength(4);
  });

  it("選択期間のログからサマリーを表示する", () => {
    vi.mocked(useRecentPower).mockReturnValue({
      data: mockPowerLogs,
      isLoading: false,
    } as ReturnType<typeof useRecentPower>);

    render(<DailySummary chartWin={createChartWindow()} />, { wrapper });

    expect(screen.getByText("0.20 kWh")).toBeInTheDocument();
    expect(screen.getByText("2800 W")).toBeInTheDocument();
    expect(screen.getByText("1483.3 W")).toBeInTheDocument();
    expect(screen.getByText("6 円")).toBeInTheDocument();
  });

  it("4 つのカードが表示される", () => {
    vi.mocked(useRecentPower).mockReturnValue({
      data: mockPowerLogs,
      isLoading: false,
    } as ReturnType<typeof useRecentPower>);

    render(<DailySummary chartWin={createChartWindow()} />, { wrapper });

    expect(screen.getByText("消費電力量")).toBeInTheDocument();
    expect(screen.getByText("ピーク電力")).toBeInTheDocument();
    expect(screen.getByText("平均電力")).toBeInTheDocument();
    expect(screen.getByText("電気代概算")).toBeInTheDocument();
  });

  it("ライブなら直近ログを期間分で取得する", () => {
    vi.mocked(useRecentPower).mockReturnValue({
      data: mockPowerLogs,
      isLoading: false,
    } as ReturnType<typeof useRecentPower>);

    render(<DailySummary chartWin={createChartWindow(180)} />, { wrapper });

    expect(useRecentPower).toHaveBeenCalledWith(180, false, true);
    expect(usePowerRange).toHaveBeenCalledWith("", "", false);
  });

  it("履歴範囲なら range ログからピークを出す", () => {
    vi.mocked(useRecentPower).mockReturnValue(idleRecent);
    vi.mocked(usePowerRange).mockReturnValue({
      data: mockPowerLogs,
      isLoading: false,
    } as ReturnType<typeof usePowerRange>);

    const from = Date.parse("2025-01-01T10:00:00Z");
    const to = Date.parse("2025-01-01T11:00:00Z");
    render(<DailySummary chartWin={commitRange(createChartWindow(), [from, to])} />, { wrapper });

    expect(useRecentPower).toHaveBeenCalledWith(60, false, false);
    expect(usePowerRange).toHaveBeenCalledWith(
      new Date(from).toISOString(),
      new Date(to).toISOString(),
      true,
    );
    expect(screen.getByText("2800 W")).toBeInTheDocument();
  });
});
