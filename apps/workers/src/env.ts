export interface CollectorEnv {
  DB: D1Database;
  NATURE_TOKEN: string;
  LINE_TOKEN: string;
  ALERT_THRESHOLD_WATTS: string;
}

export interface ExportEnv {
  DB: D1Database;
  R2: R2Bucket;
}

export interface Env extends CollectorEnv, ExportEnv {
  COST_PER_KWH: string;
  API_KEY: string;
  ALLOWED_ORIGINS: string;
}
