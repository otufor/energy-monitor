// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import "../../test/setup";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PowerChart } from "../PowerChart";
import { mockPowerLogs } from "../../test/mocks";
import { createChartWindow, type ChartWindow } from "../../chartWindow";
import { useState } from "react";

vi.mock("../../hooks/usePowerData", () => ({
  useRecentPower: vi.fn(),
  usePowerRange: vi.fn(),
  useMonitorConfig: vi.fn(),
}));

// Recharts は jsdom で SVG を描画できないためモック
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
  // Recharts 3.x hooks（チャートコンテキスト外では undefined を返す）
  useYAxisScale: () => undefined,
  useYAxisInverseScale: () => undefined,
  usePlotArea: () => undefined,
}));

import { useRecentPower, usePowerRange, useMonitorConfig } from "../../hooks/usePowerData";

const ChartHarness = () => {
  const [chartWin, setChartWin] = useState<ChartWindow>(createChartWindow);
  return <PowerChart chartWin={chartWin} setChartWin={setChartWin} />;
};

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

const idleRange = { data: undefined, isLoading: false, isError: false } as ReturnType<
  typeof usePowerRange
>;

describe("PowerChart", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(usePowerRange).mockReturnValue(idleRange);
    vi.mocked(useMonitorConfig).mockReturnValue({
      data: { alert_threshold_watts: 3000 },
    } as ReturnType<typeof useMonitorConfig>);
  });

  it("ローディング中はスケルトンを表示する", () => {
    vi.mocked(useRecentPower).mockReturnValue({
      data: undefined,
      isLoading: true,
    } as ReturnType<typeof useRecentPower>);

    const { container } = render(<ChartHarness />, { wrapper });
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1ヶ月" })).toBeInTheDocument();
  });

  it("データがある場合はグラフを表示する", () => {
    vi.mocked(useRecentPower).mockReturnValue({
      data: mockPowerLogs,
      isLoading: false,
    } as ReturnType<typeof useRecentPower>);

    render(<ChartHarness />, { wrapper });

    expect(screen.getByText("瞬時電力（直近1時間）")).toBeInTheDocument();
    expect(screen.getByTestId("area-chart")).toBeInTheDocument();
  });

  it("データが空なら期間内に計測がない旨を表示する", () => {
    vi.mocked(useRecentPower).mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useRecentPower>);

    render(<ChartHarness />, { wrapper });
    expect(screen.getByText("この期間の計測データがありません")).toBeInTheDocument();
  });

  it("期間ボタンで表示期間を切り替えられる", async () => {
    vi.mocked(useRecentPower).mockReturnValue({
      data: mockPowerLogs,
      isLoading: false,
    } as ReturnType<typeof useRecentPower>);

    render(<ChartHarness />, { wrapper });

    await userEvent.click(screen.getByRole("button", { name: "3時間" }));
    expect(screen.getByText("瞬時電力（直近3時間）")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "1週間" }));
    expect(screen.getByText("瞬時電力（直近1週間）")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "1ヶ月" }));
    expect(screen.getByText("瞬時電力（直近1ヶ月）")).toBeInTheDocument();
  });

  it("自動更新チェックボックスはデフォルトで OFF である", () => {
    vi.mocked(useRecentPower).mockReturnValue({
      data: mockPowerLogs,
      isLoading: false,
    } as ReturnType<typeof useRecentPower>);

    render(<ChartHarness />, { wrapper });

    const checkbox = screen.getByRole("checkbox", { name: "自動更新" });
    expect(checkbox).not.toBeChecked();
  });

  it("自動更新チェックボックスを ON にすると useRecentPower に autoRefresh=true が渡る", async () => {
    vi.mocked(useRecentPower).mockReturnValue({
      data: mockPowerLogs,
      isLoading: false,
    } as ReturnType<typeof useRecentPower>);

    render(<ChartHarness />, { wrapper });

    const checkbox = screen.getByRole("checkbox", { name: "自動更新" });
    await userEvent.click(checkbox);

    expect(checkbox).toBeChecked();
    expect(vi.mocked(useRecentPower)).toHaveBeenCalledWith(expect.any(Number), true, true);
  });

  it("「← 前」ボタンで過去へ移動し「現在」ボタンが有効になる", async () => {
    vi.mocked(useRecentPower).mockReturnValue({
      data: mockPowerLogs,
      isLoading: false,
    } as ReturnType<typeof useRecentPower>);
    vi.mocked(usePowerRange).mockReturnValue({
      data: mockPowerLogs,
      isLoading: false,
      isError: false,
    } as ReturnType<typeof usePowerRange>);

    render(<ChartHarness />, { wrapper });

    const nowBtn = screen.getByRole("button", { name: "現在" });
    expect(nowBtn).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "← 前" }));

    expect(nowBtn).not.toBeDisabled();
    expect(vi.mocked(useRecentPower)).toHaveBeenCalledWith(expect.any(Number), false, false);
    expect(vi.mocked(usePowerRange)).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      true,
    );
  });

  describe("ホイール操作", () => {
    beforeEach(() => {
      // API と同じ UTC 表記。ズーム範囲の計算に有効な時刻が要る
      const data = mockPowerLogs.map((l) => ({
        ...l,
        ts: l.ts.replace("T", " ").replace("Z", ""),
      }));
      const loaded = { data, isLoading: false, isError: false };
      vi.mocked(useRecentPower).mockReturnValue(loaded as ReturnType<typeof useRecentPower>);
      vi.mocked(usePowerRange).mockReturnValue(loaded as ReturnType<typeof usePowerRange>);
    });

    it("拡大して操作を止めると任意範囲として確定する", async () => {
      render(<ChartHarness />, { wrapper });
      fireEvent.wheel(screen.getByTestId("area-chart"), { deltaY: -100 });

      expect(await screen.findByRole("heading", { name: /任意/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "現在" })).toBeEnabled();
    });

    it("再描画より速く続けて回しても、回した回数だけ拡大する", async () => {
      const zoomedRange = async (dispatch: (chart: HTMLElement) => void) => {
        const { unmount } = render(<ChartHarness />, { wrapper });
        dispatch(screen.getByTestId("area-chart"));
        await screen.findByRole("heading", { name: /任意/ });
        const [from, to] = vi.mocked(usePowerRange).mock.lastCall!;
        unmount();
        return Date.parse(to) - Date.parse(from);
      };
      const wheel = () => new WheelEvent("wheel", { deltaY: -100, bubbles: true });

      const once = await zoomedRange((chart) => act(() => void chart.dispatchEvent(wheel())));
      const twice = await zoomedRange((chart) =>
        act(() => {
          chart.dispatchEvent(wheel());
          chart.dispatchEvent(wheel());
        }),
      );

      expect(twice / once).toBeCloseTo(0.8);
    });

    it.each(["範囲リセット", "24時間", "← 前"])(
      "確定する前に「%s」を押すと、拡大した範囲は後から適用されない",
      async (name) => {
        render(<ChartHarness />, { wrapper });
        fireEvent.wheel(screen.getByTestId("area-chart"), { deltaY: -100 });
        fireEvent.click(screen.getByRole("button", { name }));

        await expect(
          screen.findByRole("heading", { name: /任意/ }, { timeout: 500 }),
        ).rejects.toThrow();
      },
    );
  });
});
