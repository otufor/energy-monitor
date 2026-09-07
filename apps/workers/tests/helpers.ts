import type { Env } from "../src/index";

/**
 * テスト用の Env を組み立てる。
 *
 * Env にフィールドが増えたときの追随を一箇所で済ませるため、
 * 各テストファイルで個別に定義せずここを共有する。
 */
export const makeEnv = (overrides?: Partial<Env>): Env => ({
  DB: {} as D1Database,
  R2: {} as R2Bucket,
  NATURE_TOKEN: "test-token",
  LINE_TOKEN: "test-line-token",
  COST_PER_KWH: "30",
  ALERT_THRESHOLD_WATTS: "3000",
  API_KEY: "",
  ALLOWED_ORIGINS: "",
  ...overrides,
});
