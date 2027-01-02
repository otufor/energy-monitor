import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { buildOverview } from "../src/overview";
import { readSnapshot } from "../src/store";
import { createDb, DAY, HOUR, JST_MIDNIGHT as MIDNIGHT } from "./db";

let fixture: ReturnType<typeof createDb>;

beforeEach(() => {
  fixture = createDb();
});

afterEach(() => {
  fixture.sqlite.close();
});

async function overview() {
  const snapshot = await readSnapshot(fixture.db);
  if (!snapshot) throw new Error("Expected a power_log reading");
  return buildOverview(snapshot);
}

function constantHistory(options?: { offset?: number; wrapAt?: number; missing?: boolean }) {
  const now = MIDNIGHT + 10.5 * HOUR;
  const first = MIDNIGHT - 57 * DAY;
  const offset = options?.offset ?? 0;
  for (let boundary = first; boundary < now; boundary += HOUR) {
    if (options?.missing && boundary === MIDNIGHT + 4 * HOUR) continue;
    const counts = offset + ((boundary - first) / HOUR) * 10;
    const distance =
      options?.missing && boundary === MIDNIGHT + 3 * HOUR
        ? 601_000
        : options?.missing && boundary === MIDNIGHT + 2 * HOUR
          ? 600_000
          : 20_000;
    const isPeak = boundary === MIDNIGHT - 9 * HOUR || boundary === MIDNIGHT - 8 * HOUR;
    fixture.insert(boundary - distance, counts % 1_000_000, isPeak ? 2200 : 500);
  }
  if (options?.wrapAt) fixture.insert(options.wrapAt, 0);
  fixture.insert(now, (offset + ((now - first) / HOUR) * 10) % 1_000_000, 1000);
}

describe("get_overview の集計", () => {
  it("JST の各期間の使用量、普段の使用量、昨日のピークを求める", async () => {
    constantHistory();
    const { generated_at, current_watts, today, yesterday, ranges } = await overview();

    expect(generated_at).toBe("2026-03-10T10:30:00+09:00");
    expect(current_watts).toBe(1000);
    expect(today).toMatchObject({
      date: "2026-03-10",
      total_kwh: 10.5,
      usual_kwh_by_now: 10.5,
      difference_kwh: 0,
    });
    expect(today.hourly).toHaveLength(11);
    expect(today.hourly[0]).toEqual({ hour: 0, kwh: 1, usual_kwh: 1, complete: true });
    expect(today.hourly.at(-1)).toEqual({ hour: 10, kwh: 0.5, usual_kwh: 0.5, complete: false });
    expect(yesterday).toEqual({
      date: "2026-03-09",
      total_kwh: 24,
      peak: { at: "2026-03-09T14:59:40+09:00", watts: 2200 },
      memos: [],
    });
    expect(ranges["24h"]).toMatchObject({
      title: "直近24時間",
      from: "2026-03-09T11:00:00+09:00",
      to: generated_at,
      total_kwh: 23.5,
      usual_kwh: 23.5,
      difference_kwh: 0,
      last_point_complete: false,
      max: { label: "11時", kwh: 1 },
    });
    expect(ranges["24h"].points).toHaveLength(24);
    expect(ranges["24h"].points.at(-1)).toEqual({ label: "10時", kwh: 0.5, usual_kwh: 0.5 });
    expect(ranges["7d"]).toMatchObject({
      from: "2026-03-04T00:00:00+09:00",
      total_kwh: 154.5,
      usual_kwh: 154.5,
      difference_kwh: 0,
      daily_average_kwh: 24,
      max: { label: "3/4", kwh: 24 },
    });
    expect(ranges["7d"].points).toHaveLength(7);
    expect(ranges["30d"]).toMatchObject({
      from: "2026-02-09T00:00:00+09:00",
      total_kwh: 706.5,
      usual_kwh: 706.5,
      difference_kwh: 0,
      daily_average_kwh: 24,
      max: { label: "2/9", kwh: 24 },
    });
    expect(ranges["30d"].points).toHaveLength(30);

    const blocks = ranges["7d"].three_hour_blocks;
    expect(blocks.block_labels).toEqual([
      "0–3時",
      "3–6時",
      "6–9時",
      "9–12時",
      "12–15時",
      "15–18時",
      "18–21時",
      "21–24時",
    ]);
    expect(blocks.usual_kwh).toEqual([3, 3, 3, 3, 3, 3, 3, 3]);
    expect(blocks.days[0]).toEqual({ label: "3/4", weekday: "水", kwh: [3, 3, 3, 3, 3, 3, 3, 3] });
    expect(blocks.days.at(-1)).toEqual({
      label: "3/10",
      weekday: "火",
      kwh: [3, 3, 3, 1.5, null, null, null, null],
    });
    expect(blocks.incomplete_block_of_last_day).toBe("9–12時");
  });

  it("直近 30 日の各日を 1 時間ごとに返し、日合計と普段の値が日別の棒と合う", async () => {
    // 日ごと、時刻ごとに違う使用量にして、日や時刻の取り違えを見つける。
    const usage = (day: number, hour: number) => day + hour;
    let raw = 0;
    for (let day = -58; day <= 0; day++) {
      for (let hour = 0; hour < (day === 0 ? 11 : 24); hour++) {
        fixture.insert(MIDNIGHT + day * DAY + hour * HOUR - 20_000, raw);
        raw += usage(day + 60, hour);
      }
    }
    fixture.insert(MIDNIGHT + 10.5 * HOUR, raw);
    const { hourly_by_day, ranges, today } = await overview();

    expect(hourly_by_day).toHaveLength(30);
    expect(hourly_by_day.map(({ label }) => label)).toEqual(
      ranges["30d"].points.map(({ label }) => label),
    );
    const yesterday = hourly_by_day[28];
    expect(yesterday).toMatchObject({ label: "3/9", weekday: "月" });
    expect(yesterday.kwh).toEqual(Array.from({ length: 24 }, (_, hour) => usage(59, hour) / 10));
    const sum = (values: (number | null)[]) => values.reduce<number>((a, b) => a + (b ?? 0), 0);
    for (const [index, { kwh }] of hourly_by_day.entries()) {
      expect(sum(kwh)).toBeCloseTo(ranges["30d"].points[index].kwh ?? NaN, 1);
    }
    expect(hourly_by_day[29].kwh).toEqual([
      ...today.hourly.map(({ kwh }) => kwh),
      ...Array(13).fill(null),
    ]);
    // 普段の値は、どの画面でも、その日の直前 14 日間の同じ時刻の平均になる。
    const usual = (day: number, hour: number) =>
      sum(Array.from({ length: 14 }, (_, index) => usage(day + 60 - 14 + index, hour) / 10)) / 14;
    const hours = [...Array(24).keys()];
    for (const [index, { usual_kwh }] of hourly_by_day.entries()) {
      const day = index - 29;
      expect(usual_kwh).toEqual(hours.map((hour) => expect.closeTo(usual(day, hour), 2)));
      if (day === 0) continue;
      const total = sum(hours.map((hour) => usual(day, hour)));
      expect(ranges["30d"].points[index].usual_kwh).toBeCloseTo(total, 2);
      if (day >= -6) expect(ranges["7d"].points[day + 6].usual_kwh).toBeCloseTo(total, 2);
    }
    expect(today.hourly.map(({ usual_kwh }) => usual_kwh)).toEqual(
      hours.slice(0, 11).map((h) => expect.closeTo(usual(0, h) * (h === 10 ? 0.5 : 1), 2)),
    );
    expect(ranges["24h"].points[0]).toMatchObject({
      label: "11時",
      usual_kwh: expect.closeTo(usual(-1, 11), 2),
    });
    const weekDays = [-6, -5, -4, -3, -2, -1, 0];
    expect(ranges["7d"].three_hour_blocks.usual_kwh[1]).toBeCloseTo(
      sum(weekDays.flatMap((day) => [3, 4, 5].map((hour) => usual(day, hour)))) / 7,
      2,
    );
  });

  it("cum_raw が 999,999 から 0 に一周しても使用量を保つ", async () => {
    const firstBoundary = MIDNIGHT - 57 * DAY;
    const lastMarkBeforeWrap = MIDNIGHT + 5 * HOUR;
    const offset = 999_999 - ((lastMarkBeforeWrap - firstBoundary) / HOUR) * 10;
    constantHistory({ offset, wrapAt: lastMarkBeforeWrap + 5 * 60_000 });
    const { today, yesterday, ranges } = await overview();

    expect(today.hourly[5].kwh).toBe(1);
    expect(today.total_kwh).toBe(10.5);
    expect(yesterday.total_kwh).toBe(24);
    expect(ranges["24h"].total_kwh).toBe(23.5);
    expect(ranges["7d"].total_kwh).toBe(154.5);
    expect(ranges["30d"].total_kwh).toBe(706.5);
  });

  it("10 分を超えた計測行と欠測の時刻は null になり、日合計は前後の積算値から求める", async () => {
    constantHistory({ missing: true });
    const { today, ranges, hourly_by_day } = await overview();

    expect(today.hourly.slice(1, 6).map(({ kwh }) => kwh)).toEqual([1, null, null, null, 1]);
    expect(today.total_kwh).toBe(10.5);
    expect(ranges["24h"].total_kwh).toBe(23.5);
    expect(ranges["7d"].three_hour_blocks.days.at(-1)?.kwh.slice(0, 3)).toEqual([null, null, 3]);
    expect(hourly_by_day.at(-1)?.kwh.slice(1, 6)).toEqual([1, null, null, null, 1]);
  });

  it.each([
    {
      label: "JST 0 時直後",
      time: "00:00:45",
      seconds: 45,
      lastHour: 0,
      kwh: 0.1,
      complete: false,
      hours: 1,
    },
    {
      label: "JST 1 時ちょうど",
      time: "01:00:00",
      seconds: 3600,
      lastHour: 0,
      kwh: 0.1,
      complete: true,
      hours: 1,
    },
    {
      label: "JST 23:59",
      time: "23:59:00",
      seconds: 86340,
      lastHour: 23,
      kwh: 0.1,
      complete: false,
      hours: 24,
    },
  ])(
    "$label に保存された最新の計測行を使う",
    async ({ time, seconds, lastHour, kwh, complete, hours }) => {
      for (let hour = 0; hour <= lastHour; hour++) {
        fixture.insert(MIDNIGHT + hour * HOUR - 20_000, 100 + hour);
      }
      fixture.insert(MIDNIGHT + seconds * 1000, 101 + lastHour);
      const { generated_at, today, ranges } = await overview();

      expect(generated_at).toBe(`2026-03-10T${time}+09:00`);
      expect(today.hourly).toHaveLength(hours);
      expect(today.hourly.at(-1)).toMatchObject({ hour: lastHour, kwh, complete });
      expect(today.total_kwh).toBe(hours / 10);
      expect(ranges["24h"].last_point_complete).toBe(complete);
      expect(ranges["7d"].last_point_complete).toBe(false);
    },
  );

  it("JST 0 時ちょうどの 30 日集計は基準の初日を含む", async () => {
    for (let hour = 0; hour <= 24; hour++) {
      fixture.insert(MIDNIGHT - 44 * DAY + hour * HOUR - 20_000, 100 + hour * 10);
    }
    fixture.insert(MIDNIGHT, 400);
    const { today, ranges } = await overview();

    expect(today.hourly).toEqual([]);
    expect(ranges["30d"]).toMatchObject({
      from: "2026-02-08T00:00:00+09:00",
      last_point_complete: true,
      total_kwh: null,
      usual_kwh: null,
      difference_kwh: null,
    });
    expect(ranges["30d"].points.slice(0, 2).map(({ usual_kwh }) => usual_kwh)).toEqual([24, null]);
  });

  it("履歴が短くても利用できる基準だけで比較する", async () => {
    fixture.insert(MIDNIGHT - DAY - 20_000, 100);
    fixture.insert(MIDNIGHT - DAY + HOUR - 20_000, 110);
    fixture.insert(MIDNIGHT - 20_000, 115);
    fixture.insert(MIDNIGHT + HOUR, 130);
    const { today, yesterday, ranges } = await overview();

    expect(today).toMatchObject({ total_kwh: 1.5, usual_kwh_by_now: 1, difference_kwh: 0.5 });
    expect(yesterday.total_kwh).toBe(1.5);
    expect(ranges["30d"].usual_kwh).toBeNull();
  });

  it("1 行だけのとき、普段の使用量と比較結果は欠測になる", async () => {
    fixture.insert(MIDNIGHT + 45_000, 100);
    const { today, yesterday, ranges } = await overview();

    expect(today).toMatchObject({
      total_kwh: null,
      usual_kwh_by_now: null,
      difference_kwh: null,
      hourly: [{ hour: 0, kwh: null, usual_kwh: null, complete: false }],
    });
    expect(yesterday).toMatchObject({ total_kwh: null, peak: null });
    for (const range of Object.values(ranges)) {
      expect(range).toMatchObject({ usual_kwh: null, difference_kwh: null, max: null });
      expect(range.points.every(({ usual_kwh }) => usual_kwh === null)).toBe(true);
    }
    expect(ranges["7d"].daily_average_kwh).toBeNull();
    expect(ranges["7d"].three_hour_blocks.usual_kwh).toEqual(Array(8).fill(null));
  });

  // 毎時 1 kWh ずつ増える 65 日分。outages の区間だけ計測が抜ける。
  function steadyHistory(now: number, outages: [from: number, to: number][] = []) {
    const first = MIDNIGHT - 65 * DAY;
    for (let time = first; time <= now; time += 6 * 60_000) {
      if (outages.some(([from, to]) => time >= from && time < to)) continue;
      fixture.insert(time, Math.floor((time - first) / (6 * 60_000)));
    }
  }

  it("JST 0 時をまたぐ短い欠測では、日合計を前後の計測から按分する", async () => {
    const now = MIDNIGHT + 18 * HOUR;
    steadyHistory(now, [[MIDNIGHT - 0.3 * HOUR, MIDNIGHT + 0.1 * HOUR]]);
    const { today, yesterday, ranges } = await overview();

    expect(today.hourly[0].kwh).toBeNull();
    expect(today.total_kwh).toBeCloseTo(18, 0);
    expect(Math.abs(today.difference_kwh ?? Infinity)).toBeLessThan(0.3);
    expect(yesterday.total_kwh).toBeCloseTo(24, 0);
    expect(ranges["30d"].points.every(({ kwh }) => kwh !== null)).toBe(true);
  });

  it("期間の始まりと途中が短く欠測しても、期間の合計と普段の差がずれない", async () => {
    const weekStart = MIDNIGHT - 6 * DAY;
    const middle = MIDNIGHT - 3 * DAY;
    steadyHistory(MIDNIGHT + 10.5 * HOUR, [
      [weekStart - 0.2 * HOUR, weekStart + 0.1 * HOUR],
      [middle - 0.2 * HOUR, middle + 0.1 * HOUR],
    ]);
    const { total_kwh, difference_kwh } = (await overview()).ranges["7d"];

    expect(Math.abs((total_kwh ?? 0) - 154.5)).toBeLessThan(0.3);
    expect(Math.abs(difference_kwh ?? Infinity)).toBeLessThan(0.3);
  });

  it("JST 0 時をまたぐ長い欠測では、日合計を 0 ではなく欠測にする", async () => {
    steadyHistory(MIDNIGHT + 18 * HOUR, [[MIDNIGHT - 5 * HOUR, MIDNIGHT + 5 * HOUR]]);
    const { today, yesterday, ranges } = await overview();

    expect(today).toMatchObject({ total_kwh: null, difference_kwh: null });
    expect(yesterday.total_kwh).toBeNull();
    expect(ranges["7d"].points.slice(-2).map(({ kwh }) => kwh)).toEqual([null, null]);
    expect(Math.abs((ranges["7d"].total_kwh ?? 0) - 162)).toBeLessThan(0.3);
  });

  it("基準に一度も計測がない時刻を 0 とみなさない", async () => {
    for (let hour = 15; hour <= 34; hour++) {
      fixture.insert(MIDNIGHT - DAY + hour * HOUR - 20_000, hour * 10);
    }
    fixture.insert(MIDNIGHT + 10.5 * HOUR, 345);
    const { today, ranges } = await overview();

    expect(today).toMatchObject({ total_kwh: 10.5, usual_kwh_by_now: null, difference_kwh: null });
    expect(today.hourly[0]).toMatchObject({ kwh: 1, usual_kwh: null });
    expect(ranges["7d"].three_hour_blocks.usual_kwh).toEqual(Array(8).fill(null));
  });

  it("power_log が空なら集計用の計測行がないと返す", async () => {
    await expect(readSnapshot(fixture.db)).resolves.toBeNull();
  });

  it.each([0, 1000])(
    "平均 3.325 kWh を 3.33 kWh に丸める (cum_raw 開始値 %i)",
    async (startingRaw) => {
      let raw = startingRaw;
      for (const [index, usage] of [33, 33, 33, 34].entries()) {
        const start = MIDNIGHT - (4 - index) * DAY;
        fixture.insert(start - 20_000, raw);
        raw += usage;
        for (let hour = 1; hour < 24; hour++) {
          fixture.insert(start + hour * HOUR - 20_000, raw);
        }
      }
      fixture.insert(MIDNIGHT - 20_000, raw);
      fixture.insert(MIDNIGHT + HOUR, raw);

      const { today, ranges } = await overview();
      expect(today.usual_kwh_by_now).toBe(3.33);
      expect(ranges["7d"].daily_average_kwh).toBe(3.33);
    },
  );
});
