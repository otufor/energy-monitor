import type { Env } from "./index";
import type { NatureRemoAppliance } from "@energy-monitor/types";
import { unitFactor } from "@energy-monitor/types";

// ECHONET Lite プロパティコード
const EPC_WATTS = 0xe7; // 231: 瞬時電力計測値 (W)
const EPC_AMPERE = 0xe8; // 232: 瞬時電流計測値 (A×10)
const EPC_CUM_FORWARD = 0xe0; // 224: 正方向積算電力量（買電）
const EPC_COEFFICIENT = 0xd3; // 211: 係数
const EPC_UNIT = 0xe1; // 225: 積算電力量単位
const EPC_DIGITS = 0xd7; // 215: 有効桁数（最大値 = 10^digits - 1）

/** Nature Remo Cloud API から家電一覧を取得する */
async function fetchNatureRemo(token: string) {
  const res = await fetch("https://api.nature.global/1/appliances", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Nature Remo API error: ${res.status}`);
  return res.json<NatureRemoAppliance[]>();
}

/**
 * 家電一覧からスマートメーターの計測値を抽出する。
 * スマートメーターが見つからない場合は null を返す。
 */
export function extractSmartMeterData(appliances: NatureRemoAppliance[]) {
  const sm = appliances.find((a) => a.type === "EL_SMART_METER");
  if (!sm?.smart_meter) return null;

  const props = sm.smart_meter.echonetlite_properties;

  // val は10進数文字列で返されるため parseInt(val, 10) で変換する
  const findProp = (epc: number) => props.find((p) => p.epc === epc);
  const getInt = (epc: number, fallback: number) =>
    findProp(epc) ? parseInt(findProp(epc)!.val, 10) : fallback;

  const watts = getInt(EPC_WATTS, 0); // W
  const ampere = getInt(EPC_AMPERE, 0) / 10; // A×10 → A
  const cum_raw = getInt(EPC_CUM_FORWARD, 0);
  const coefficient = getInt(EPC_COEFFICIENT, 1); // 未設定時は 1
  const unitCode = getInt(EPC_UNIT, 0x01); // 未設定時は 0x01 (0.1 kWh)
  const digits = getInt(EPC_DIGITS, 6); // 未設定時は 6桁（最大 999,999）

  // 実積算電力量 (kWh) = 生の値 × 係数 × 単位係数
  const cum_kwh = parseFloat((cum_raw * coefficient * unitFactor(unitCode)).toFixed(4));

  // オーバーフロー検知用に最大値を計算して保持
  const maxCount = Math.pow(10, digits) - 1;

  return { watts, ampere, cum_raw, cum_kwh, maxCount };
}

/**
 * LINE Notify でメッセージを送信する。
 * HTTP エラー時は Error をスローする。
 */
async function notifyLine(token: string, message: string) {
  const res = await fetch("https://notify-api.line.me/api/notify", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: `message=${encodeURIComponent(message)}`,
  });
  if (!res.ok) throw new Error(`LINE Notify error: ${res.status}`);
}

/**
 * 通知を送るが、失敗しても収集本体を止めない。
 * 通知はあくまで副次的な機能であり、送信できないことを理由に
 * 計測値の記録を諦めるべきではないため、ここでエラーを吸収する。
 */
async function tryNotify(token: string, message: string) {
  try {
    await notifyLine(token, message);
  } catch (e) {
    console.error("LINE notify failed:", e instanceof Error ? e.message : String(e));
  }
}

/**
 * 積算値が maxCount のどれだけ近くまで来ていたら「一周した」とみなすかの比率。
 * 有効桁数いっぱいまで進んでいた場合のみ真の巻き戻りと判定する。
 */
const WRAP_THRESHOLD_RATIO = 0.9;

/** 積算値の減少をどう解釈したか */
type CumDecrease = "none" | "wrap" | "anomaly";

/**
 * 直前の積算値からの減少を分類する。
 *
 * 単に「減った」だけでは、有効桁数を使い切った正常な一周と、
 * メーター交換やデータ異常による減少とを区別できない。
 * EPC 0xD7（有効桁数）から導いた maxCount を使い、
 * 直前値が上限付近まで来ていた場合のみ巻き戻りとみなす。
 */
export function classifyCumDecrease(
  prevCumRaw: number | null,
  currentCumRaw: number,
  maxCount: number,
): CumDecrease {
  if (prevCumRaw === null || prevCumRaw <= currentCumRaw) return "none";
  return prevCumRaw >= maxCount * WRAP_THRESHOLD_RATIO ? "wrap" : "anomaly";
}

/**
 * Nature Remo からデータを収集して D1 に記録するメインコレクター。
 * 積算電力量のオーバーフロー検知と閾値超過アラートも行う。
 *
 * 記録を通知より先に行うのは、通知の失敗で INSERT が飛ばされると
 * オーバーフロー直後の cum_raw が DB に残り続け、以降毎分同じ経路で
 * 失敗して収集が二度と復旧しなくなるため。
 */
export async function collector(env: Env) {
  const appliances = await fetchNatureRemo(env.NATURE_TOKEN);
  const data = extractSmartMeterData(appliances);
  if (!data) return;

  // 直前の cum_raw を取得してオーバーフロー検知
  const prev = await env.DB.prepare(
    "SELECT cum_raw FROM power_log ORDER BY ts DESC LIMIT 1",
  ).first<{ cum_raw: number }>();

  // 積算値の減少をどう解釈するかは INSERT 前に確定させる
  const decrease = classifyCumDecrease(prev?.cum_raw ?? null, data.cum_raw, data.maxCount);

  await env.DB.prepare(
    `INSERT INTO power_log (ts, watts, ampere, cum_raw, cum_kwh)
     VALUES (datetime('now'), ?, ?, ?, ?)`,
  )
    .bind(data.watts, data.ampere, data.cum_raw, data.cum_kwh)
    .run();

  if (!env.LINE_TOKEN) return;

  if (decrease === "wrap") {
    await tryNotify(
      env.LINE_TOKEN,
      `ℹ️ 積算電力量カウンターが一周しました\n(${prev!.cum_raw} → ${data.cum_raw} / 上限 ${data.maxCount})`,
    );
  } else if (decrease === "anomaly") {
    await tryNotify(
      env.LINE_TOKEN,
      `⚠️ 積算電力量が減少しました\n(${prev!.cum_raw} → ${data.cum_raw})\n` +
        `上限 ${data.maxCount} に達していないため、メーター交換やデータ異常の可能性があります。`,
    );
  }

  const threshold = parseFloat(env.ALERT_THRESHOLD_WATTS);
  if (Number.isFinite(threshold) && data.watts > threshold) {
    await tryNotify(
      env.LINE_TOKEN,
      `⚠️ 消費電力が高い状態です\n現在: ${data.watts} W (閾値: ${threshold} W)`,
    );
  }
}
