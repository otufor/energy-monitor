import { describe, it, expect } from "vite-plus/test";
import {
  toJstDateString,
  previousJstDate,
  todayJstDateString,
  SQL_JST_DAY,
  jstDayUtcBounds,
} from "../src/jst";

describe("toJstDateString / previousJstDate", () => {
  it.each([
    ["UTC 深夜は JST では翌日", "2025-01-01T15:30:00Z", "2025-01-02"],
    ["UTC 昼は JST でも同日", "2025-01-01T03:00:00Z", "2025-01-01"],
    ["JST 日付境界の直前", "2025-01-01T14:59:59Z", "2025-01-01"],
  ])("%s", (_label, iso, expected) => {
    expect(toJstDateString(new Date(iso))).toBe(expected);
  });

  it("JST 0:30 に走ったとき、直前に終了した JST の日付を返す", () => {
    expect(previousJstDate(new Date("2025-01-02T15:30:00Z"))).toBe("2025-01-02");
  });

  it("todayJstDateString は now の JST 暦日", () => {
    expect(todayJstDateString(new Date("2025-01-01T15:30:00Z"))).toBe("2025-01-02");
  });

  it("SQL リテラルは +9 hours", () => {
    expect(SQL_JST_DAY).toBe("date(ts, '+9 hours')");
  });

  it("jstDayUtcBounds は JST 暦日を UTC 半開区間にする", () => {
    expect(jstDayUtcBounds("2025-01-01")).toEqual({
      fromUtc: "2024-12-31 15:00:00",
      toUtc: "2025-01-01 15:00:00",
    });
  });
});
