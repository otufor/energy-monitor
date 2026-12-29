import { describe, it, expect } from "vite-plus/test";
import {
  createChartWindow,
  isLive,
  isFreeMode,
  rangeQuery,
  summaryQuery,
  goBack,
  goForward,
  goLive,
  clearFree,
  setPeriod,
  commitRange,
  zoomDomain,
  panDomain,
  chartTitle,
} from "./chartWindow";

const NOW = Date.parse("2025-01-01T12:00:00Z");

describe("chartWindow", () => {
  it("初期状態はライブ", () => {
    const w = createChartWindow();
    expect(isLive(w)).toBe(true);
    expect(rangeQuery(w)).toBeNull();
    expect(summaryQuery(w)).toEqual({ kind: "recent", minutes: 60 });
    expect(chartTitle(w)).toBe("瞬時電力（直近1時間）");
  });

  it("履歴・任意範囲のサマリーは range になる", () => {
    const anchored = goBack(createChartWindow(60), NOW);
    expect(summaryQuery(anchored)).toEqual({
      kind: "range",
      from: new Date(NOW - 120 * 60_000).toISOString(),
      to: new Date(NOW - 60 * 60_000).toISOString(),
    });

    const freed = commitRange(createChartWindow(), [NOW - 2000, NOW]);
    expect(summaryQuery(freed)).toEqual({
      kind: "range",
      from: new Date(NOW - 2000).toISOString(),
      to: new Date(NOW).toISOString(),
    });
  });

  it("goBack はライブから period だけ過去のアンカーになる", () => {
    const w = goBack(createChartWindow(60), NOW);
    expect(isLive(w)).toBe(false);
    expect(w.anchorTime).toBe(NOW - 60 * 60_000);
    expect(rangeQuery(w)?.to).toBe(new Date(NOW - 60 * 60_000).toISOString());
  });

  it("goForward は現在を越えたらライブに戻る", () => {
    const past = goBack(createChartWindow(60), NOW);
    expect(isLive(goForward(past, NOW))).toBe(true);
  });

  it("goForward はライブでは何もしない", () => {
    const w = createChartWindow();
    expect(goForward(w, NOW)).toEqual(w);
  });

  it("setPeriod は freeRange を捨てて期間だけ変える", () => {
    const w = setPeriod(commitRange(createChartWindow(), [NOW - 1000, NOW]), 180);
    expect(w.periodMinutes).toBe(180);
    expect(isFreeMode(w)).toBe(false);
    expect(chartTitle(w)).toBe("瞬時電力（直近3時間）");
  });

  it("1週間・1ヶ月のタイトルを出せる", () => {
    expect(chartTitle(createChartWindow(10_080))).toBe("瞬時電力（直近1週間）");
    expect(chartTitle(createChartWindow(43_200))).toBe("瞬時電力（直近1ヶ月）");
  });

  it("clearFree はアンカーを残す", () => {
    const anchored = goBack(createChartWindow(60), NOW);
    const freed = commitRange(anchored, [NOW - 2000, NOW - 1000]);
    expect(isFreeMode(freed)).toBe(true);
    const cleared = clearFree(freed);
    expect(cleared.anchorTime).toBe(anchored.anchorTime);
    expect(isFreeMode(cleared)).toBe(false);
  });

  it("goLive はアンカーも free も消す", () => {
    expect(isLive(goLive(goBack(createChartWindow(), NOW)))).toBe(true);
  });

  it("zoomDomain はカーソル位置を中心に縮める", () => {
    const [a, b] = zoomDomain([0, 1000], 0.5, false);
    expect(b - a).toBe(800);
    expect((a + b) / 2).toBe(500);
  });

  it("panDomain は右ドラッグで過去へ", () => {
    const [a, b] = panDomain([0, 1000], 100, 200);
    expect(a).toBe(-500);
    expect(b).toBe(500);
  });
});
