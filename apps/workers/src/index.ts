import { Hono } from "hono";
import type { Context } from "hono";
import { cors } from "hono/cors";
import { previousJstDate } from "@energy-monitor/types";
import { collector } from "./collector";
import { powerRouter } from "./api";
import { exportDailyCsv } from "./export";
import { DAILY_EXPORT_CRON } from "./cron";
import type { Env } from "./env";

export type { CollectorEnv, Env, ExportEnv } from "./env";

const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "https://energy-monitor-8sa.pages.dev",
  "https://energy-monitor-notebook.mh076144.workers.dev",
];

/** dashboard のプレビュー。pages.dev は誰でも使えるため、自分のプロジェクト名まで確かめる */
const isPagesPreviewOrigin = (origin: string) =>
  /^https:\/\/[a-z0-9-]+\.energy-monitor-8sa\.pages\.dev$/i.test(origin);

const isAllowedOrigin = (origin: string, allowed: string[]) =>
  allowed.includes(origin) || isPagesPreviewOrigin(origin);

/**
 * X-Api-Key が env.API_KEY と一致するか判定する。
 * API_KEY 未設定時は常に false（＝閉じる側に倒す）。
 *
 * 保護対象が増えても判定を一箇所に保ち、比較方法を強化したときに
 * 片方だけ更新して穴が残ることがないようにする。
 */
const hasValidApiKey = (c: Context<{ Bindings: Env }>) =>
  Boolean(c.env.API_KEY) && c.req.header("X-Api-Key") === c.env.API_KEY;

export const createApp = () => {
  const app = new Hono<{ Bindings: Env }>();

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: err instanceof Error ? err.message : "Internal Server Error" }, 500);
  });

  // セキュリティヘッダー
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("X-XSS-Protection", "1; mode=block");
    c.header("Content-Security-Policy", "default-src 'none'");
    c.header("Referrer-Policy", "no-referrer");
  });

  // CORS: 環境変数 ALLOWED_ORIGINS (カンマ区切り) で制限。未設定時は既知の UI と Pages preview を許可する。
  app.use("*", async (c, next) => {
    const configured = (c.env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean);
    const allowed = configured.length > 0 ? configured : DEFAULT_ALLOWED_ORIGINS;
    return cors({
      origin: (origin) => {
        if (!origin) return "";
        return isAllowedOrigin(origin, allowed) ? origin : "";
      },
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Content-Type", "X-Api-Key"],
    })(c, next);
  });

  // 読み取り API は公開し、書き込み系だけ API キーで保護する。
  app.use("/api/*", async (c, next) => {
    if (c.req.method === "OPTIONS" || c.req.method === "GET") {
      return next();
    }
    if (!hasValidApiKey(c)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    return next();
  });

  app.route("/api", powerRouter);

  // Dev only: manual trigger for scheduled collector (API キー認証必須)
  app.get("/dev/collect", async (c) => {
    if (!hasValidApiKey(c)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    try {
      await collector(c.env);
      return c.json({ ok: true });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return c.json({ ok: false, error: msg }, 500);
    }
  });

  return app;
};

const app = createApp();

/** cron の種類に応じて実行するジョブを振り分ける */
export async function runScheduled(cron: string, scheduledTime: number, env: Env) {
  if (cron === DAILY_EXPORT_CRON) {
    const date = previousJstDate(new Date(scheduledTime));
    try {
      const { rows } = await exportDailyCsv(env, date);
      console.log(`daily export: ${date} (${rows} rows)`);
    } catch (e) {
      // アーカイブの失敗で毎分の収集まで巻き込まないよう、ここで握る
      console.error("daily export failed:", e instanceof Error ? e.message : String(e));
    }
    return;
  }

  await collector(env);
}

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduled(event.cron, event.scheduledTime, env));
  },
};
