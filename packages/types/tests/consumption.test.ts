import { describe, it, expect } from "vite-plus/test";
import {
  classifyCumDecrease,
  inferMaxCount,
  sampleDeltaKwh,
  periodConsumptionKwh,
  dailySummaryFromLogs,
} from "../src/consumption";

describe("classifyCumDecrease", () => {
  const MAX = 999999;
  const boundary = MAX * 0.9;

  it.each([
    ["直前データなし", null, 10, "none"],
    ["増加している", 100, 200, "none"],
    ["同値", 100, 100, "none"],
    ["上限の 90% 丁度からの減少は一周", Math.ceil(boundary), 10, "wrap"],
    ["上限の 90% 未満からの減少は異常", Math.floor(boundary) - 1, 10, "anomaly"],
    ["ごく小さい値からの減少は異常", 9999, 10, "anomaly"],
  ] as const)("%s", (_label, prev, current, expected) => {
    expect(classifyCumDecrease(prev, current, MAX)).toBe(expected);
  });
});

describe("inferMaxCount", () => {
  it("6 桁未満でも家庭用の既定 999999 を返す", () => {
    expect(inferMaxCount(10)).toBe(999999);
    expect(inferMaxCount(5167)).toBe(999999);
  });

  it("7 桁なら 9999999", () => {
    expect(inferMaxCount(1_000_000)).toBe(9_999_999);
  });
});

describe("periodConsumptionKwh", () => {
  it("単調増加なら終端と始端の差に一致する", () => {
    const samples = [
      { cum_raw: 1000, cum_kwh: 100 },
      { cum_raw: 1010, cum_kwh: 101 },
      { cum_raw: 1125, cum_kwh: 112.5 },
    ];
    expect(periodConsumptionKwh(samples)).toBeCloseTo(12.5);
  });

  it("wrap 日は MAX−MIN せず一周分を足す", () => {
    const samples = [
      { cum_raw: 999_990, cum_kwh: 99_999 },
      { cum_raw: 10, cum_kwh: 1 },
    ];
    // (999999+1 - 999990 + 10) * 0.1 = 2.0
    expect(periodConsumptionKwh(samples)).toBeCloseTo(2);
  });

  it("anomaly の区間は 0 とし、前後の増加は残す", () => {
    const samples = [
      { cum_raw: 1000, cum_kwh: 100 },
      { cum_raw: 10, cum_kwh: 1 },
      { cum_raw: 20, cum_kwh: 2 },
    ];
    expect(sampleDeltaKwh(samples[0]!, samples[1]!)).toBe(0);
    expect(periodConsumptionKwh(samples)).toBeCloseTo(1);
  });

  it("点が 1 つなら 0", () => {
    expect(periodConsumptionKwh([{ cum_raw: 100, cum_kwh: 10 }])).toBe(0);
  });
});

describe("dailySummaryFromLogs", () => {
  it("空なら null", () => {
    expect(dailySummaryFromLogs("2025-01-01", [], 30)).toBeNull();
  });

  it("peak と total_kwh と cost を一箇所で出す", () => {
    const summary = dailySummaryFromLogs(
      "2025-01-01",
      [
        { ts: "2025-01-01 00:01:00", watts: 800, cum_raw: 1000, cum_kwh: 100 },
        { ts: "2025-01-01 00:02:00", watts: 2800, cum_raw: 1010, cum_kwh: 101 },
        { ts: "2025-01-01 00:03:00", watts: 400, cum_raw: 1125, cum_kwh: 112.5 },
      ],
      30,
    );
    expect(summary).toEqual({
      date: "2025-01-01",
      total_kwh: 12.5,
      peak_watts: 2800,
      peak_time: "2025-01-01 00:02:00",
      avg_watts: 1333.3,
      cost_yen: 375,
    });
  });

  it("バケットの peak は watts_max を使う", () => {
    const summary = dailySummaryFromLogs(
      "2025-01-01",
      [
        { ts: "2025-01-01 00:00:00", watts: 800, watts_max: 900, cum_raw: 1000, cum_kwh: 100 },
        { ts: "2025-01-01 01:00:00", watts: 700, watts_max: 3500, cum_raw: 1100, cum_kwh: 110 },
      ],
      30,
    );
    expect(summary?.peak_watts).toBe(3500);
    expect(summary?.peak_time).toBe("2025-01-01 01:00:00");
  });
});
