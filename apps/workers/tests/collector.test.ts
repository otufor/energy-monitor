import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test";
import { classifyCumDecrease, collector, extractSmartMeterData } from "../src/collector";
import type { Env } from "../src/index";
import { unitFactor } from "@energy-monitor/types";
import type { NatureRemoAppliance } from "@energy-monitor/types";

// EPC コード定数
const EPC_WATTS = 0xe7; // 231
const EPC_AMPERE = 0xe8; // 232
const EPC_CUM_FORWARD = 0xe0; // 224
const EPC_COEFFICIENT = 0xd3; // 211
const EPC_UNIT = 0xe1; // 225
const EPC_DIGITS = 0xd7; // 215

// val は10進数文字列で返される
const makeAppliance = (props: { epc: number; val: string }[]): NatureRemoAppliance[] => [
  {
    id: "appliance-1",
    type: "EL_SMART_METER",
    smart_meter: {
      echonetlite_properties: props.map((p) => ({
        ...p,
        updated_at: "2025-01-01T00:00:00Z",
      })),
    },
  },
];

describe("extractSmartMeterData", () => {
  it("実 API レスポンス相当のデータを正しく解析する", () => {
    // 実際の API レスポンス例 (val は10進数文字列)
    // epc=211 val='1', epc=215 val='6', epc=224 val='837062',
    // epc=225 val='1', epc=231 val='3086'
    const appliances = makeAppliance([
      { epc: EPC_COEFFICIENT, val: "1" }, // 係数 = 1
      { epc: EPC_DIGITS, val: "6" }, // 6桁
      { epc: EPC_CUM_FORWARD, val: "837062" }, // 積算値
      { epc: EPC_UNIT, val: "1" }, // 0x01 → 0.1 kWh
      { epc: EPC_WATTS, val: "3086" }, // 3086 W
    ]);

    const result = extractSmartMeterData(appliances);

    expect(result).not.toBeNull();
    expect(result?.watts).toBe(3086);
    expect(result?.cum_raw).toBe(837062);
    expect(result?.cum_kwh).toBe(83706.2); // 837062 × 1 × 0.1
    expect(result?.maxCount).toBe(999999);
  });

  it("係数が 3 の場合に正しく乗算する", () => {
    const appliances = makeAppliance([
      { epc: EPC_WATTS, val: "800" },
      { epc: EPC_AMPERE, val: "36" }, // 3.6A
      { epc: EPC_CUM_FORWARD, val: "1000" },
      { epc: EPC_COEFFICIENT, val: "3" },
      { epc: EPC_UNIT, val: "1" }, // 0.1 kWh
      { epc: EPC_DIGITS, val: "6" },
    ]);

    const result = extractSmartMeterData(appliances);
    expect(result?.cum_kwh).toBe(300); // 1000 × 3 × 0.1
  });

  it("単位コード 0 (1 kWh) を正しく処理する", () => {
    const appliances = makeAppliance([
      { epc: EPC_WATTS, val: "500" },
      { epc: EPC_AMPERE, val: "22" },
      { epc: EPC_CUM_FORWARD, val: "1234" },
      { epc: EPC_COEFFICIENT, val: "1" },
      { epc: EPC_UNIT, val: "0" }, // 0 → 1 kWh
      { epc: EPC_DIGITS, val: "6" },
    ]);

    const result = extractSmartMeterData(appliances);
    expect(result?.cum_kwh).toBe(1234); // 1234 × 1 × 1.0
  });

  it("type が EL_SMART_METER でない場合は null を返す", () => {
    const appliances: NatureRemoAppliance[] = [{ id: "a1", type: "AC" }];
    expect(extractSmartMeterData(appliances)).toBeNull();
  });

  it("type が EL の場合も null を返す（正しくは EL_SMART_METER）", () => {
    const appliances: NatureRemoAppliance[] = [
      { id: "a1", type: "EL", smart_meter: { echonetlite_properties: [] } },
    ];
    expect(extractSmartMeterData(appliances)).toBeNull();
  });

  it("空の配列は null を返す", () => {
    expect(extractSmartMeterData([])).toBeNull();
  });

  it("係数・単位が未設定の場合はデフォルト値 (係数=1, 単位=0.1) を使う", () => {
    const appliances = makeAppliance([
      { epc: EPC_WATTS, val: "800" },
      { epc: EPC_CUM_FORWARD, val: "5167" },
      // EPC_COEFFICIENT, EPC_UNIT は省略
    ]);

    const result = extractSmartMeterData(appliances);
    expect(result?.cum_kwh).toBe(516.7); // 5167 × 1(default) × 0.1(default)
  });

  it("EPC_AMPERE 未設定の場合は 0 を返す", () => {
    // 実 API レスポンスで EPC 0xE8 が含まれない場合がある
    const appliances = makeAppliance([
      { epc: EPC_WATTS, val: "3086" },
      { epc: EPC_CUM_FORWARD, val: "837062" },
      { epc: EPC_COEFFICIENT, val: "1" },
      { epc: EPC_UNIT, val: "1" },
    ]);

    const result = extractSmartMeterData(appliances);
    expect(result?.ampere).toBe(0);
  });

  it("オーバーフロー検知用の maxCount を正しく計算する", () => {
    const appliances = makeAppliance([
      { epc: EPC_WATTS, val: "100" },
      { epc: EPC_CUM_FORWARD, val: "0" },
      { epc: EPC_COEFFICIENT, val: "1" },
      { epc: EPC_UNIT, val: "1" },
      { epc: EPC_DIGITS, val: "6" },
    ]);

    const result = extractSmartMeterData(appliances);
    expect(result?.maxCount).toBe(999999); // 10^6 - 1
  });
});

describe("unitFactor", () => {
  it.each([
    [0, 1],
    [1, 0.1],
    [2, 0.01],
    [3, 0.001],
    [4, 0.0001],
    [10, 10],
    [11, 100],
    [12, 1000],
    [13, 10000],
  ])("unitCode %i → %f", (code, expected) => {
    expect(unitFactor(code)).toBe(expected);
  });

  it("未定義コードは 0.1 を返す", () => {
    expect(unitFactor(255)).toBe(0.1);
  });
});

// --- collector() 本体 ---

/**
 * D1 のモック。prepare() が SELECT と INSERT の両方で使われるため、
 * first() と bind().run() の双方を備えたオブジェクトを返す。
 */
const makeMockDb = (prevCumRaw: number | null) => {
  const run = vi.fn().mockResolvedValue({ success: true });
  const bind = vi.fn().mockReturnValue({ run });
  const first = vi.fn().mockResolvedValue(prevCumRaw === null ? null : { cum_raw: prevCumRaw });
  const prepare = vi.fn().mockReturnValue({ bind, first });
  return { db: { prepare } as unknown as D1Database, prepare, bind, run, first };
};

const makeCollectorEnv = (db: D1Database, overrides?: Partial<Env>): Env =>
  ({
    DB: db,
    R2: {} as R2Bucket,
    NATURE_TOKEN: "test-token",
    LINE_TOKEN: "test-line-token",
    COST_PER_KWH: "30",
    ALERT_THRESHOLD_WATTS: "3000",
    API_KEY: "",
    ALLOWED_ORIGINS: "",
    ...overrides,
  }) as Env;

/** cum_raw を指定した Nature Remo API レスポンスを組み立てる */
const smartMeterResponse = (watts: number, cumRaw: number) =>
  makeAppliance([
    { epc: EPC_WATTS, val: String(watts) },
    { epc: EPC_AMPERE, val: "35" },
    { epc: EPC_CUM_FORWARD, val: String(cumRaw) },
    { epc: EPC_COEFFICIENT, val: "1" },
    { epc: EPC_UNIT, val: "1" },
    { epc: EPC_DIGITS, val: "6" },
  ]);

/** fetch の第1引数から URL 文字列を取り出す */
const urlOf = (input: RequestInfo | URL): string => {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

/**
 * fetch のモック。Nature Remo には成功を返し、LINE Notify には
 * lineOk に応じて成功/失敗を返す。
 */
const stubFetch = (appliances: NatureRemoAppliance[], lineOk: boolean) => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = urlOf(input);
    if (url.includes("api.nature.global")) {
      return new Response(JSON.stringify(appliances), { status: 200 });
    }
    if (url.includes("notify-api.line.me")) {
      return new Response("", { status: lineOk ? 200 : 401 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const lineCalls = (fetchMock: ReturnType<typeof stubFetch>) =>
  fetchMock.mock.calls.filter(([input]) => urlOf(input).includes("notify-api.line.me"));

/** LINE Notify 呼び出しの n 番目のメッセージ本文をデコードして返す */
const lineMessage = (fetchMock: ReturnType<typeof stubFetch>, index = 0): string => {
  const body = lineCalls(fetchMock)[index]?.[1]?.body;
  return typeof body === "string" ? decodeURIComponent(body) : "";
};

describe("collector", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it("通知が失敗しても計測値の INSERT は実行される", async () => {
    // 積算値が減少（prev 999000 > 現在 10）し、かつ LINE が 401 を返す。
    // 通知を INSERT より先に await していると INSERT に到達せず、
    // 以降 prev が更新されないまま毎分失敗し続けて収集が復旧しなくなる。
    const { db, bind, run } = makeMockDb(999000);
    const fetchMock = stubFetch(smartMeterResponse(500, 10), false);

    await expect(collector(makeCollectorEnv(db))).resolves.toBeUndefined();

    expect(run).toHaveBeenCalledTimes(1);
    expect(bind).toHaveBeenCalledWith(500, 3.5, 10, expect.any(Number));
    expect(lineCalls(fetchMock)).toHaveLength(1);
  });

  it("上限付近からの減少は一周として通知し、かつ INSERT も実行する", async () => {
    // 6 桁 → maxCount 999999。999000 は上限の 90% を超えているので巻き戻り
    const { db, run } = makeMockDb(999000);
    const fetchMock = stubFetch(smartMeterResponse(500, 10), true);

    await collector(makeCollectorEnv(db));

    expect(run).toHaveBeenCalledTimes(1);
    expect(lineMessage(fetchMock)).toContain("一周しました");
  });

  it("上限に達していない減少は異常として通知する", async () => {
    // 9999 は maxCount 999999 の 90% に遠く及ばないので、一周ではなく
    // メーター交換やデータ異常を疑うべきケース
    const { db, run } = makeMockDb(9999);
    const fetchMock = stubFetch(smartMeterResponse(500, 10), true);

    await collector(makeCollectorEnv(db));

    expect(run).toHaveBeenCalledTimes(1);
    const msg = lineMessage(fetchMock);
    expect(msg).toContain("積算電力量が減少しました");
    expect(msg).not.toContain("一周しました");
  });

  it("積算値が増えている通常時は減少通知を送らない", async () => {
    const { db, run } = makeMockDb(100);
    const fetchMock = stubFetch(smartMeterResponse(500, 200), true);

    await collector(makeCollectorEnv(db));

    expect(run).toHaveBeenCalledTimes(1);
    expect(lineCalls(fetchMock)).toHaveLength(0);
  });

  it("初回収集（直前データなし）でも減少通知を送らない", async () => {
    const { db, run } = makeMockDb(null);
    const fetchMock = stubFetch(smartMeterResponse(500, 10), true);

    await collector(makeCollectorEnv(db));

    expect(run).toHaveBeenCalledTimes(1);
    expect(lineCalls(fetchMock)).toHaveLength(0);
  });

  it("LINE_TOKEN が空なら通知せず INSERT のみ実行する", async () => {
    const { db, run } = makeMockDb(999000);
    const fetchMock = stubFetch(smartMeterResponse(9999, 10), true);

    await collector(makeCollectorEnv(db, { LINE_TOKEN: "" }));

    expect(run).toHaveBeenCalledTimes(1);
    expect(lineCalls(fetchMock)).toHaveLength(0);
  });

  it("閾値超過時は警告通知を送る", async () => {
    const { db, run } = makeMockDb(10);
    const fetchMock = stubFetch(smartMeterResponse(5000, 20), true);

    await collector(makeCollectorEnv(db));

    expect(run).toHaveBeenCalledTimes(1);
    expect(lineMessage(fetchMock)).toContain("消費電力が高い状態です");
  });
});

describe("classifyCumDecrease", () => {
  const MAX = 999999; // 6 桁
  const boundary = MAX * 0.9; // 899999.1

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
