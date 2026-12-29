import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test";
import { Hono } from "hono";
import { powerRouter, resolveBucket } from "../src/api";
import { createApp, type Env } from "../src/index";
import { makeEnv as makeBaseEnv } from "./helpers";

// D1Database のモック
const mockD1 = {
  prepare: vi.fn(),
};

const makeEnv = (overrides?: Partial<Env>): Env =>
  makeBaseEnv({ DB: mockD1 as unknown as D1Database, ...overrides });

const makeApp = (env: Env) => {
  const app = new Hono<{ Bindings: Env }>();
  app.route("/api", powerRouter);
  return (path: string, init?: RequestInit) =>
    app.fetch(new Request(`http://localhost${path}`, init), env);
};

const makeWorkerApp = (env: Env) => {
  const app = createApp();
  return (path: string, init?: RequestInit) =>
    app.fetch(new Request(`http://localhost${path}`, init), env);
};

describe("GET /api/power/recent", () => {
  beforeEach(() => vi.clearAllMocks());

  it("直近の電力ログを返す", async () => {
    const mockRows = [
      { ts: "2025-01-01 00:01:00", watts: 800, ampere: 3.5, cum_raw: 1001, cum_kwh: 100.1 },
      { ts: "2025-01-01 00:02:00", watts: 850, ampere: 3.7, cum_raw: 1002, cum_kwh: 100.2 },
    ];
    mockD1.prepare.mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({ results: mockRows }),
      }),
    });

    const res = await makeApp(makeEnv())("/api/power/recent?minutes=60");
    expect(res.status).toBe(200);

    const json = (await res.json()) as Array<{ watts: number }>;
    expect(json).toHaveLength(2);
    expect(json[0].watts).toBe(800);
  });

  it("minutes パラメータのデフォルト値は 60", async () => {
    mockD1.prepare.mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({ results: [] }),
      }),
    });

    const res = await makeApp(makeEnv())("/api/power/recent");
    expect(res.status).toBe(200);

    const bindArg = mockD1.prepare().bind.mock.calls[0][0];
    expect(bindArg).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });
});

describe("GET /api/power/recent バリデーション", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    [0, "最小値未満"],
    [-1, "負の値"],
    [43201, "最大値超過"],
  ])("minutes=%i (%s) は 400 を返す", async (minutes) => {
    const res = await makeApp(makeEnv())(`/api/power/recent?minutes=${minutes}`);
    expect(res.status).toBe(400);
  });
});

describe("GET /api/power/range", () => {
  beforeEach(() => vi.clearAllMocks());

  it("from と to を指定すると対応する期間のデータを返す", async () => {
    const mockRows = [
      { ts: "2025-01-01 00:01:00", watts: 800, ampere: 3.5, cum_raw: 1001, cum_kwh: 100.1 },
    ];
    mockD1.prepare.mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({ results: mockRows }),
      }),
    });

    const res = await makeApp(makeEnv())(
      "/api/power/range?from=2025-01-01T00:00:00Z&to=2025-01-01T01:00:00Z",
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as Array<{ watts: number }>;
    expect(json).toHaveLength(1);
    expect(json[0].watts).toBe(800);
  });

  it("from が未指定の場合は 400 を返す", async () => {
    const res = await makeApp(makeEnv())("/api/power/range?to=2025-01-01T01:00:00Z");
    expect(res.status).toBe(400);
  });

  it("to が未指定の場合は 400 を返す", async () => {
    const res = await makeApp(makeEnv())("/api/power/range?from=2025-01-01T00:00:00Z");
    expect(res.status).toBe(400);
  });

  it("from が不正な日付文字列の場合は 400 を返す", async () => {
    const res = await makeApp(makeEnv())(
      "/api/power/range?from=not-a-date&to=2025-01-01T01:00:00Z",
    );
    expect(res.status).toBe(400);
  });
});

describe("GET /api/summary/:date バリデーション", () => {
  beforeEach(() => vi.clearAllMocks());

  it("date が YYYY-MM-DD 形式でない場合は 400 を返す", async () => {
    const res = await makeApp(makeEnv())("/api/summary/2025-1-1");
    expect(res.status).toBe(400);
  });
});

describe("GET /api/summary/recent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  const stubLogs = (rows: unknown[]) => {
    mockD1.prepare.mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({ results: rows }),
      }),
    });
  };

  it("直近期間のピークと消費を返す", async () => {
    stubLogs([
      { ts: "2025-01-01 11:01:00", watts: 800, ampere: 3.5, cum_raw: 1000, cum_kwh: 100 },
      { ts: "2025-01-01 11:30:00", watts: 2200, ampere: 10, cum_raw: 1125, cum_kwh: 112.5 },
    ]);

    const res = await makeApp(makeEnv())("/api/summary/recent?minutes=60");
    expect(res.status).toBe(200);

    const json = (await res.json()) as Record<string, number | string>;
    expect(json.total_kwh).toBe(12.5);
    expect(json.peak_watts).toBe(2200);
    expect(json.cost_yen).toBe(375);
  });

  it("minutes が範囲外なら 400 を返す", async () => {
    const res = await makeApp(makeEnv())("/api/summary/recent?minutes=0");
    expect(res.status).toBe(400);
  });

  it("データなしは 404 を返す", async () => {
    stubLogs([]);
    const res = await makeApp(makeEnv())("/api/summary/recent");
    expect(res.status).toBe(404);
  });
});

describe("GET /api/summary/range", () => {
  beforeEach(() => vi.clearAllMocks());

  const stubLogs = (rows: unknown[]) => {
    mockD1.prepare.mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({ results: rows }),
      }),
    });
  };

  it("指定範囲のサマリーを返す", async () => {
    stubLogs([
      { ts: "2025-01-01 00:01:00", watts: 800, ampere: 3.5, cum_raw: 1000, cum_kwh: 100 },
      { ts: "2025-01-01 00:30:00", watts: 2800, ampere: 12, cum_raw: 1125, cum_kwh: 112.5 },
    ]);

    const res = await makeApp(makeEnv())(
      "/api/summary/range?from=2025-01-01T00:00:00Z&to=2025-01-01T01:00:00Z",
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, number | string>;
    expect(json.peak_watts).toBe(2800);
    expect(json.total_kwh).toBe(12.5);
  });

  it("from が未指定なら 400 を返す", async () => {
    const res = await makeApp(makeEnv())("/api/summary/range?to=2025-01-01T01:00:00Z");
    expect(res.status).toBe(400);
  });

  it("/summary/range は日次サマリーの date として扱わない", async () => {
    stubLogs([]);
    const res = await makeApp(makeEnv())(
      "/api/summary/range?from=2025-01-01T00:00:00Z&to=2025-01-01T01:00:00Z",
    );
    expect(res.status).toBe(404);
  });
});

describe("POST /api/export/daily", () => {
  beforeEach(() => vi.clearAllMocks());

  it("指定した日付のデータを CSV として R2 に保存する", async () => {
    const mockRows = [
      { ts: "2025-01-01 00:01:00", watts: 800, ampere: 3.5, cum_raw: 1001, cum_kwh: 100.1 },
    ];
    mockD1.prepare.mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({ results: mockRows }),
      }),
    });
    const mockPut = vi.fn().mockResolvedValue(undefined);
    const env = makeEnv({ R2: { put: mockPut } as unknown as R2Bucket });

    const res = await makeApp(env)("/api/export/daily", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: "2025-01-01" }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; rows: number };
    expect(json.ok).toBe(true);
    expect(json.rows).toBe(1);
    expect(mockPut).toHaveBeenCalledWith("daily/2025-01-01.csv", expect.stringContaining("800"), {
      httpMetadata: { contentType: "text/csv" },
    });
  });

  it("date が未指定の場合は 400 を返す", async () => {
    const res = await makeApp(makeEnv())("/api/export/daily", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });
});

describe("GET /api/summary/:date", () => {
  beforeEach(() => vi.clearAllMocks());

  const stubLogs = (rows: unknown[]) => {
    mockD1.prepare.mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({ results: rows }),
      }),
    });
  };

  it("日次サマリーを返す", async () => {
    stubLogs([
      { ts: "2025-01-01 00:01:00", watts: 800, ampere: 3.5, cum_raw: 1000, cum_kwh: 100 },
      { ts: "2025-01-01 18:30:00", watts: 2200, ampere: 10, cum_raw: 1125, cum_kwh: 112.5 },
    ]);

    const res = await makeApp(makeEnv())("/api/summary/2025-01-01");
    expect(res.status).toBe(200);

    const json = (await res.json()) as Record<string, number | string>;
    expect(json.total_kwh).toBe(12.5);
    expect(json.cost_yen).toBe(375); // 12.5 * 30
    expect(json.peak_watts).toBe(2200);
    expect(json.peak_time).toBe("2025-01-01 18:30:00");
  });

  it("データなしは 404 を返す", async () => {
    stubLogs([]);

    const res = await makeApp(makeEnv())("/api/summary/2025-01-01");
    expect(res.status).toBe(404);
  });

  it("COST_PER_KWH 設定が電気代計算に反映される", async () => {
    stubLogs([
      { ts: "2025-01-01 12:00:00", watts: 1000, ampere: 4, cum_raw: 100, cum_kwh: 10 },
      { ts: "2025-01-01 18:00:00", watts: 1000, ampere: 4, cum_raw: 200, cum_kwh: 20 },
    ]);

    const res = await makeApp(makeEnv({ COST_PER_KWH: "40" }))("/api/summary/2025-01-01");
    const json = (await res.json()) as Record<string, number>;
    expect(json.cost_yen).toBe(400); // 10 * 40
  });

  it("wrap した日の total_kwh は一周分を含める", async () => {
    stubLogs([
      { ts: "2025-01-01 10:00:00", watts: 800, ampere: 3, cum_raw: 999_990, cum_kwh: 99_999 },
      { ts: "2025-01-01 10:01:00", watts: 900, ampere: 4, cum_raw: 10, cum_kwh: 1 },
    ]);

    const res = await makeApp(makeEnv())("/api/summary/2025-01-01");
    const json = (await res.json()) as Record<string, number>;
    expect(json.total_kwh).toBe(2);
  });
});

describe("GET /api/config", () => {
  it("ALERT_THRESHOLD_WATTS を返す", async () => {
    const res = await makeApp(makeEnv({ ALERT_THRESHOLD_WATTS: "2500" }))("/api/config");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ alert_threshold_watts: 2500 });
  });

  it("未設定なら 3000", async () => {
    const res = await makeApp(makeEnv({ ALERT_THRESHOLD_WATTS: "" }))("/api/config");
    expect(await res.json()).toEqual({ alert_threshold_watts: 3000 });
  });
});

describe("CORS preflight", () => {
  beforeEach(() => vi.clearAllMocks());

  it("許可済み origin からの OPTIONS を認証前に通す", async () => {
    const res = await makeWorkerApp(makeEnv({ API_KEY: "secret" }))("/api/summary/2025-01-01", {
      method: "OPTIONS",
      headers: {
        Origin: "https://energy-monitor-notebook.mh076144.workers.dev",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "X-Api-Key",
      },
    });

    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://energy-monitor-notebook.mh076144.workers.dev",
    );
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("X-Api-Key");
  });

  const allowedOriginFor = async (origin: string) => {
    const res = await makeWorkerApp(makeEnv())("/api/summary/2025-01-01", {
      method: "OPTIONS",
      headers: { Origin: origin, "Access-Control-Request-Method": "GET" },
    });
    return res.headers.get("Access-Control-Allow-Origin");
  };

  it.each([
    "https://energy-monitor-8sa.pages.dev",
    "https://6df4c3b2.energy-monitor-8sa.pages.dev",
  ])("dashboard の本番とプレビューを許可する: %s", async (origin) => {
    expect(await allowedOriginFor(origin)).toBe(origin);
  });

  it.each([
    "https://energy-monitor.pages.dev",
    "https://evil-energy-monitor-8sa.pages.dev",
    "https://energy-monitor-8sa.pages.dev.example.com",
  ])("別サイトは許可しない: %s", async (origin) => {
    expect(await allowedOriginFor(origin)).toBeNull();
  });
});

describe("API auth", () => {
  beforeEach(() => vi.clearAllMocks());

  it("GET API は API キーなしで利用できる", async () => {
    mockD1.prepare.mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({
          results: [
            { ts: "2025-01-01 12:00:00", watts: 1000, ampere: 4, cum_raw: 100, cum_kwh: 10 },
            { ts: "2025-01-01 13:00:00", watts: 1000, ampere: 4, cum_raw: 200, cum_kwh: 20 },
          ],
        }),
      }),
    });

    const res = await makeWorkerApp(makeEnv({ API_KEY: "secret" }))("/api/summary/2025-01-01");
    expect(res.status).toBe(200);
  });

  it("POST API は API キーなしだと 401 を返す", async () => {
    const res = await makeWorkerApp(makeEnv({ API_KEY: "secret" }))("/api/export/daily", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: "2025-01-01" }),
    });

    expect(res.status).toBe(401);
  });
});

describe("間引き (resolution)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-01-01T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  /** prepare に渡された SQL を返す */
  const sqlOf = () => String(mockD1.prepare.mock.calls[0][0]);
  /** bind に渡された引数を返す */
  const bindArgs = () => mockD1.prepare().bind.mock.calls[0];

  const stubRows = () => {
    mockD1.prepare.mockReturnValue({
      bind: vi.fn().mockReturnValue({
        all: vi.fn().mockResolvedValue({ results: [] }),
      }),
    });
  };

  it("短い期間は生データをそのまま返す（集約しない）", async () => {
    stubRows();
    // 1 時間 = 60 点。MAX_POINTS 以内なので間引く必要がない
    const res = await makeApp(makeEnv())(
      "/api/power/range?from=2025-01-01T00:00:00Z&to=2025-01-01T01:00:00Z",
    );

    expect(res.status).toBe(200);
    expect(sqlOf()).not.toContain("GROUP BY");
    expect(bindArgs()).toEqual(["2025-01-01 00:00:00", "2025-01-01 01:00:00"]);
  });

  it("長い期間はバケット集約して点数を抑える", async () => {
    stubRows();
    // 90 日 = 7,776,000 秒。1 日超はチャート上限 720 点。
    // 3600 秒だと 2160 点なので 10800 秒（3 時間）が選ばれる
    const res = await makeApp(makeEnv())(
      "/api/power/range?from=2025-01-01T00:00:00Z&to=2025-04-01T00:00:00Z",
    );

    expect(res.status).toBe(200);
    expect(sqlOf()).toContain("GROUP BY");
    expect(sqlOf()).toContain("watts_max");
    expect(bindArgs()).toEqual([10800, 10800, "2025-01-01 00:00:00", "2025-04-01 00:00:00", 10800]);
  });

  it("resolution を明示指定するとその粒度が使われる", async () => {
    stubRows();
    const res = await makeApp(makeEnv())(
      "/api/power/range?from=2025-01-01T00:00:00Z&to=2025-01-01T01:00:00Z&resolution=900",
    );

    expect(res.status).toBe(200);
    expect(sqlOf()).toContain("GROUP BY");
    expect(bindArgs()[0]).toBe(900);
  });

  it("許可されていない resolution は 400 を返す", async () => {
    stubRows();
    const res = await makeApp(makeEnv())(
      "/api/power/range?from=2025-01-01T00:00:00Z&to=2025-01-01T01:00:00Z&resolution=7",
    );

    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string };
    expect(json.error).toContain("resolution must be one of");
  });

  it("recent も長い期間ではバケット集約する", async () => {
    stubRows();
    // 7 日 = 604,800 秒。300 秒だと 2016 点で超えるため 900 秒が選ばれる
    const res = await makeApp(makeEnv())("/api/power/recent?minutes=10080");

    expect(res.status).toBe(200);
    expect(sqlOf()).toContain("GROUP BY");
    expect(bindArgs()).toEqual([900, 900, "2024-12-25 12:00:00", 900]);
  });

  it("recent の 1 ヶ月は 1 時間バケットで集約する", async () => {
    stubRows();
    // 30 日 = 2,592,000 秒。チャート上限 720 点なら 3600 秒 = 720 点
    const res = await makeApp(makeEnv())("/api/power/recent?minutes=43200");

    expect(res.status).toBe(200);
    expect(sqlOf()).toContain("GROUP BY");
    expect(bindArgs()).toEqual([3600, 3600, "2024-12-02 12:00:00", 3600]);
  });

  it("点数が上限を超える明示 resolution は自動粒度へ落とす", async () => {
    stubRows();
    // 30 日を 1 分粒度にすると 43200 点。MAX_POINTS(2000) 超なので 1800 秒へ
    const res = await makeApp(makeEnv())("/api/power/recent?minutes=43200&resolution=60");

    expect(res.status).toBe(200);
    expect(sqlOf()).toContain("GROUP BY");
    expect(bindArgs()[0]).toBe(1800);
  });

  it("recent の既定 60 分は生データのまま", async () => {
    stubRows();
    const res = await makeApp(makeEnv())("/api/power/recent");

    expect(res.status).toBe(200);
    expect(sqlOf()).not.toContain("GROUP BY");
    expect(bindArgs()).toEqual(["2025-01-01 11:00:00"]);
  });
});

describe("resolveBucket", () => {
  it("24 時間は 1 分粒度のまま", () => {
    expect(resolveBucket(86_400, null)).toBe(60);
  });

  it("1 週間は 15 分粒度", () => {
    expect(resolveBucket(7 * 86_400, null)).toBe(900);
  });

  it("1 ヶ月は 1 時間粒度", () => {
    expect(resolveBucket(30 * 86_400, null)).toBe(3600);
  });

  it("MAX_POINTS 以内の明示 resolution はそのまま使う", () => {
    expect(resolveBucket(30 * 86_400, 1800)).toBe(1800);
  });

  it("MAX_POINTS を超える明示 resolution は落とす", () => {
    expect(resolveBucket(30 * 86_400, 60)).toBe(1800);
  });
});
