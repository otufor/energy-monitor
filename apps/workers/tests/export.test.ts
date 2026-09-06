import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test";
import {
  exportDailyCsv,
  previousJstDate,
  toJstDateString,
  R2NotConfiguredError,
} from "../src/export";
import { DAILY_EXPORT_CRON, runScheduled } from "../src/index";
import type { Env } from "../src/index";

const makeEnv = (overrides?: Partial<Env>): Env =>
  ({
    DB: {} as D1Database,
    R2: {} as R2Bucket,
    NATURE_TOKEN: "test-token",
    LINE_TOKEN: "",
    COST_PER_KWH: "30",
    ALERT_THRESHOLD_WATTS: "3000",
    API_KEY: "",
    ALLOWED_ORIGINS: "",
    ...overrides,
  }) as Env;

/** 指定した行を返す D1 モック */
const makeDb = (rows: unknown[]) => {
  const all = vi.fn().mockResolvedValue({ results: rows });
  const bind = vi.fn().mockReturnValue({ all });
  return { db: { prepare: vi.fn().mockReturnValue({ bind }) } as unknown as D1Database, bind };
};

const makeR2 = () => {
  const put = vi.fn().mockResolvedValue(undefined);
  return { r2: { put } as unknown as R2Bucket, put };
};

describe("toJstDateString / previousJstDate", () => {
  it.each([
    ["UTC 深夜は JST では翌日", "2025-01-01T15:30:00Z", "2025-01-02"],
    ["UTC 昼は JST でも同日", "2025-01-01T03:00:00Z", "2025-01-01"],
    ["JST 日付境界の直前", "2025-01-01T14:59:59Z", "2025-01-01"],
  ])("%s", (_label, iso, expected) => {
    expect(toJstDateString(new Date(iso))).toBe(expected);
  });

  it("JST 0:30 に走ったとき、直前に終了した JST の日付を返す", () => {
    // UTC 2025-01-02 15:30 = JST 2025-01-03 00:30。終わったばかりの日は 01-02
    expect(previousJstDate(new Date("2025-01-02T15:30:00Z"))).toBe("2025-01-02");
  });
});

describe("exportDailyCsv", () => {
  beforeEach(() => vi.clearAllMocks());

  it("指定日のログを CSV にして R2 に保存する", async () => {
    const { db, bind } = makeDb([
      { ts: "2025-01-01 00:01:00", watts: 800, ampere: 3.5, cum_raw: 1001, cum_kwh: 100.1 },
      { ts: "2025-01-01 00:02:00", watts: 850, ampere: 3.7, cum_raw: 1002, cum_kwh: 100.2 },
    ]);
    const { r2, put } = makeR2();

    const result = await exportDailyCsv(makeEnv({ DB: db, R2: r2 }), "2025-01-01");

    expect(result.rows).toBe(2);
    expect(bind).toHaveBeenCalledWith("2025-01-01");
    expect(put).toHaveBeenCalledTimes(1);

    const [key, body] = put.mock.calls[0];
    expect(key).toBe("daily/2025-01-01.csv");
    expect(String(body).split("\n")).toEqual([
      "ts,watts,ampere,cum_raw,cum_kwh",
      "2025-01-01 00:01:00,800,3.5,1001,100.1",
      "2025-01-01 00:02:00,850,3.7,1002,100.2",
    ]);
  });

  it("R2 が未設定なら R2NotConfiguredError を投げる", async () => {
    const { db } = makeDb([]);
    await expect(
      exportDailyCsv(makeEnv({ DB: db, R2: undefined as unknown as R2Bucket }), "2025-01-01"),
    ).rejects.toBeInstanceOf(R2NotConfiguredError);
  });
});

describe("runScheduled", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.unstubAllGlobals());

  const scheduledTime = Date.parse("2025-01-02T15:30:00Z");

  it("日次 cron ではアーカイブだけを実行し、Nature Remo は叩かない", async () => {
    const { db } = makeDb([]);
    const { r2, put } = makeR2();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await runScheduled(DAILY_EXPORT_CRON, scheduledTime, makeEnv({ DB: db, R2: r2 }));

    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][0]).toBe("daily/2025-01-02.csv");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("毎分 cron では収集を実行する（Nature Remo を叩く）", async () => {
    const run = vi.fn().mockResolvedValue({ success: true });
    const db = {
      prepare: vi.fn().mockReturnValue({
        bind: vi.fn().mockReturnValue({ run }),
        first: vi.fn().mockResolvedValue(null),
      }),
    } as unknown as D1Database;

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            id: "a1",
            type: "EL_SMART_METER",
            smart_meter: {
              echonetlite_properties: [
                { epc: 0xe7, val: "500", updated_at: "2025-01-01T00:00:00Z" },
                { epc: 0xe0, val: "1000", updated_at: "2025-01-01T00:00:00Z" },
              ],
            },
          },
        ]),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await runScheduled("* * * * *", scheduledTime, makeEnv({ DB: db }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("api.nature.global");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("アーカイブが失敗しても例外を外に投げない", async () => {
    const { db } = makeDb([]);
    const env = makeEnv({ DB: db, R2: undefined as unknown as R2Bucket });

    await expect(runScheduled(DAILY_EXPORT_CRON, scheduledTime, env)).resolves.toBeUndefined();
  });
});
