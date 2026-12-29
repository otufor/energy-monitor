/**
 * ローカル D1 にスキーマを適用する。
 * cf dev と同じ DB になるよう、ID は cloudflare.config.ts から読む。
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import loadConfig from "../cloudflare.config.ts";

const { worker } = loadConfig({ mode: "development" });
const schema = readFileSync(new URL("../src/schema.sql", import.meta.url), "utf8");
const { status } = spawnSync("cf", ["d1", "raw", worker.env.DB.id, "--local", "--sql", schema], {
  stdio: "inherit",
});
process.exit(status ?? 1);
