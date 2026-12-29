import { describe, it, expect } from "vite-plus/test";
import { DEFAULT_ALERT_THRESHOLD_WATTS, parseAlertThreshold } from "../src/threshold";
import { peakWatts } from "../src/peak";
import { unitFactor } from "../src/units";

describe("parseAlertThreshold", () => {
  it("数値文字列を返す", () => {
    expect(parseAlertThreshold("3000")).toBe(3000);
  });

  it("未設定・非数は null", () => {
    expect(parseAlertThreshold("")).toBeNull();
    expect(parseAlertThreshold(undefined)).toBeNull();
    expect(parseAlertThreshold("nope")).toBeNull();
  });

  it("既定値は 3000", () => {
    expect(DEFAULT_ALERT_THRESHOLD_WATTS).toBe(3000);
  });
});

describe("peakWatts", () => {
  it("watts_max があればそちらを使う", () => {
    expect(peakWatts({ watts: 800, watts_max: 2400 })).toBe(2400);
  });

  it("生データは watts", () => {
    expect(peakWatts({ watts: 800 })).toBe(800);
  });
});

describe("unitFactor", () => {
  it("0x01 は 0.1", () => {
    expect(unitFactor(0x01)).toBe(0.1);
  });

  it("未定義は 0.1", () => {
    expect(unitFactor(0xff)).toBe(0.1);
  });
});
