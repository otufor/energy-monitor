export interface PowerLog {
  id?: number;
  ts: string;
  watts: number;
  ampere: number;
  /** 正方向積算電力量の生の値（係数・単位適用前） */
  cum_raw: number;
  /** 正方向積算電力量 (kWh)。係数×単位を適用済み */
  cum_kwh: number;
  /**
   * バケット内の最大瞬時電力 (W)。
   * 長期間のクエリでサーバー側が間引いた場合のみ含まれる。
   * watts は平均値になるため、ピーク検出にはこちらを使う。
   */
  watts_max?: number;
}

export interface DailySummary {
  date: string;
  total_kwh: number;
  peak_watts: number;
  peak_time: string;
  avg_watts: number;
  cost_yen: number;
}

export interface MonitorConfig {
  alert_threshold_watts: number;
}

export interface NatureRemoProperty {
  epc: number;
  val: string;
  updated_at: string;
}

export interface NatureRemoAppliance {
  id: string;
  /** スマートメーターは "EL_SMART_METER" */
  type: string;
  smart_meter?: {
    echonetlite_properties: NatureRemoProperty[];
  };
}
