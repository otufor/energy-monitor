import { bindings, defineConfig } from "cf/config";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "energy-monitor-mcp",
    entrypoint: "src/index.ts",
    compatibilityDate: "2026-12-17",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      DB: bindings.d1({ name: "energy-db", id: "cd726043-02c4-4cae-bc1b-726c382f2442" }),
      // cf dev は宣言済みの secret を読み込む。本番は登録前でもデプロイできるよう宣言しない。
      ...(mode === "development" && { API_KEY: bindings.secret() }),
    },
    // デプロイ時もダッシュボードで登録した secret を保持する。
    unsafe: {
      metadata: { keep_bindings: ["plain_text", "json", "secret_text", "secret_key"] },
    },
    // traces で 1 回ごとの CPU 時間を残す。無料枠の上限は 10 ms。
    observability: { logs: { enabled: true, invocationLogs: false }, traces: { enabled: true } },
  },
}));
