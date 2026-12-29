import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "energy-monitor-workers",
    entrypoint: "src/index.ts",
    compatibilityDate: "2026-03-17",
    compatibilityFlags: ["nodejs_compat"],
    triggers: [
      triggers.scheduled({ schedule: "* * * * *" }), // 毎分: データ収集
      triggers.scheduled({ schedule: "30 15 * * *" }), // UTC 15:30 = JST 翌 0:30: 前日ぶんの CSV を R2 へ退避
    ],
    env: {
      DB: bindings.d1({ name: "energy-db", id: "cd726043-02c4-4cae-bc1b-726c382f2442" }),
      R2: bindings.r2({ name: "energy-reports" }),
      COST_PER_KWH: bindings.text("30"),
      ALERT_THRESHOLD_WATTS: bindings.text("3000"),
      // カンマ区切りで許可するオリジンを設定
      // 例: "https://energy-monitor-8sa.pages.dev,http://localhost:5173"
      ALLOWED_ORIGINS: bindings.text(""),
      // cf dev は宣言した secret だけを .dev.vars から読む。
      // 本番で宣言すると未登録の secret があるだけでデプロイが失敗するため、開発時に限る。
      ...(mode === "development" && {
        NATURE_TOKEN: bindings.secret(),
        LINE_TOKEN: bindings.secret(),
        API_KEY: bindings.secret(),
      }),
    },
    // cf には Wrangler の keep_vars がなく、ここに書いていない変数はデプロイで消える。
    // ダッシュボードで設定した変数と secret を残すため、アップロード時の指定を直接渡す。
    unsafe: {
      metadata: { keep_bindings: ["plain_text", "json", "secret_text", "secret_key"] },
    },
  },
}));
