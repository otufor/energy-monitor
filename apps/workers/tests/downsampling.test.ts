import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { PowerLog } from "@energy-monitor/types";
import { createApp } from "../src/index";
import { makeEnv } from "./helpers";

const NOW = "2025-02-01 12:00:00";

/** 31 日ぶん、毎分 1 行。1 行だけ 9000 W にして、平均に埋もれないことを確かめる */
const seededDb = () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../src/schema.sql", import.meta.url), "utf8"));
  db.exec(`
    WITH RECURSIVE minute(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM minute WHERE n < 44639)
    INSERT INTO power_log (ts, watts, ampere, cum_raw, cum_kwh)
    SELECT datetime('${NOW}', '-' || n || ' minutes'), 400, 4, 50000 - n, (50000 - n) / 10.0
    FROM minute;
    UPDATE power_log SET watts = 9000 WHERE ts = '2025-01-31 08:17:00';
  `);
  return db;
};

/** node:sqlite は D1 と同じく JS の数値を REAL として渡すため、型の違いも再現できる */
const asD1 = (db: DatabaseSync) =>
  ({
    prepare: (sql: string) => ({
      bind: (...args: (string | number)[]) => ({
        all: async () => ({ results: db.prepare(sql).all(...args) }),
      }),
    }),
  }) as unknown as D1Database;

describe("間引いた電力ログの行数", () => {
  let db: DatabaseSync;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(`${NOW.replace(" ", "T")}Z`), toFake: ["Date"] });
    db = seededDb();
  });
  afterEach(() => {
    db.close();
    vi.useRealTimers();
  });

  const fetchLogs = async (path: string) => {
    const res = await createApp().request(path, undefined, makeEnv({ DB: asD1(db) }));
    expect(res.status).toBe(200);
    return res.json<PowerLog[]>();
  };

  // 期間の先頭は区間の途中から始まるため、点数は「期間 ÷ 粒度」より 1 つ多い
  it.each([
    ["1 ヶ月は 1 時間", "/api/power/recent?minutes=43200", 721, /:00:00$/],
    ["1 週間は 15 分", "/api/power/recent?minutes=10080", 673, /:(00|15|30|45):00$/],
    ["明示した 5 分", "/api/power/recent?minutes=1440&resolution=300", 289, /[05]:00$/],
    [
      "範囲指定の 7 日は 15 分",
      "/api/power/range?from=2025-01-25T12:00:00Z&to=2025-02-01T12:00:00Z",
      673,
      /:(00|15|30|45):00$/,
    ],
  ])("%sごとに 1 行へまとめる", async (_name, path, rows, boundary) => {
    const logs = await fetchLogs(path);

    expect(logs).toHaveLength(rows);
    expect(logs.every((l) => boundary.test(l.ts))).toBe(true);
  });

  it("1 分だけの高負荷も最大値として残す", async () => {
    const logs = await fetchLogs("/api/power/recent?minutes=43200");

    expect(logs.find((l) => l.ts === "2025-01-31 08:00:00")).toMatchObject({
      watts: 543.3,
      watts_max: 9000,
    });
  });

  it("積算値は区間の最後の計測値を返し、カウンターが 0 に戻っても古い値を残さない", async () => {
    // 11:50 に 999999 から 0 へ戻り、期間の最後は 12:00 の 10
    db.exec(`
      UPDATE power_log SET cum_raw = (cum_raw + 950010) % 1000000;
      UPDATE power_log SET cum_kwh = cum_raw / 10.0;
    `);

    const logs = await fetchLogs(
      "/api/power/range?from=2025-01-02T11:59:00Z&to=2025-02-01T11:59:00Z",
    );

    expect(logs.at(-2)).toMatchObject({ ts: "2025-02-01 10:00:00", cum_raw: 999949 });
    expect(logs.at(-1)).toMatchObject({ ts: "2025-02-01 11:00:00", cum_raw: 9, cum_kwh: 0.9 });
  });
});
