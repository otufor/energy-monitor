#!/usr/bin/env node
// energy-monitor を隔離環境で起動・操作し、証拠を残す。使い方は ../SKILL.md。
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const HERE = path.dirname(SELF);
const REPO = path.resolve(HERE, "../../../..");
const WORKERS = path.join(REPO, "apps/workers");
const DASHBOARD = path.join(REPO, "apps/dashboard");
const CF = path.join(WORKERS, "node_modules/.bin/cf");
const VP = path.join(DASHBOARD, "node_modules/.bin/vp");
const RUNS = path.join(REPO, ".verify.local"); // .gitignore の *.local に一致する
const API_KEY = "verify-api-key";
const HOST = "127.0.0.1";

const die = (msg) => {
  console.error(`verify: ${msg}`);
  process.exit(1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const print = (v) => console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));

// ---- run の管理 ----
const paths = (id) => {
  const dir = path.join(RUNS, id);
  return {
    dir,
    file: path.join(dir, "run.json"),
    state: path.join(dir, "state"),
    evidence: path.join(dir, "evidence"),
    project: path.join(dir, "state/worker"),
    meter: path.join(dir, "state/meter.json"),
  };
};
const liveRuns = () =>
  fs.existsSync(RUNS) ? fs.readdirSync(RUNS).filter((id) => fs.existsSync(paths(id).file)) : [];

const args = process.argv.slice(2);
const takeOption = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args.splice(i, 2)[1];
};
const requestedRun = takeOption("--run") ?? process.env.VERIFY_RUN;

const currentRun = () => {
  const live = liveRuns();
  if (requestedRun) {
    if (!live.includes(requestedRun)) die(`run ${requestedRun} は起動していません`);
    return readJson(paths(requestedRun).file);
  }
  if (live.length === 0) die("起動中の run がありません。先に up を実行してください");
  if (live.length > 1) die(`run が複数あります。--run で指定してください: ${live.join(", ")}`);
  return readJson(paths(live[0]).file);
};

// PID は再利用されるので、起動時刻も一致したときだけ自分のプロセスとみなす。
// ps の lstart は WSL で 1 秒ほど揺れるため、Linux では /proc の起動 tick を使う。
const startedAt = (pid) => {
  try {
    if (process.platform === "linux")
      return fs.readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\) /s, "").split(" ")[19];
  } catch {
    return "";
  }
  return spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C" },
  }).stdout.trim();
};
const isOurs = (p) => Boolean(p.started) && startedAt(p.pid) === p.started;

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on("error", reject);
    s.listen(0, HOST, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const cfEnv = () => ({ ...process.env, CI: "1", CF_SEND_TELEMETRY: "false" });
/** run 専用プロジェクトで cf を実行する。--local のデータもその中に閉じる。 */
const cfLocal = (p, argv) =>
  execFileSync(CF, [...argv, "--local"], {
    cwd: p.project,
    env: cfEnv(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

/**
 * 本物の cloudflare.config.ts を読み込み、入口と変数だけ差し替えた一時プロジェクトを作る。
 * apps/workers の外で動かすので、本物の .dev.vars と .cloudflare/state には触れない。
 */
const writeProject = (p, vars) => {
  fs.mkdirSync(p.project, { recursive: true });
  fs.symlinkSync(path.join(WORKERS, "node_modules"), path.join(p.project, "node_modules"));
  fs.copyFileSync(path.join(WORKERS, "package.json"), path.join(p.project, "package.json"));
  const q = JSON.stringify;
  const text = Object.entries(vars).map(([k, v]) => `${k}: bindings.text(${q(v)})`);
  fs.writeFileSync(
    path.join(p.project, "cloudflare.config.ts"),
    `import { bindings, defineConfig } from "cf/config";
import load from ${q(path.join(WORKERS, "cloudflare.config.ts"))};
export default defineConfig(async (ctx) => {
  const { worker } = await load(ctx);
  return {
    worker: {
      ...worker,
      entrypoint: ${q(path.join(HERE, "worker-entry.mjs"))},
      env: { ...worker.env, ${text.join(", ")} },
    },
  };
});
`,
  );
  fs.writeFileSync(
    path.join(p.project, "vite.config.ts"),
    `import { cloudflare } from "@cloudflare/vite-plugin";
import base from ${q(path.join(WORKERS, "vite.config.ts"))};
export default { ...base, plugins: [cloudflare({ inspectorPort: false, types: { generate: false } })] };
`,
  );
};

// ---- up / doctor / down ----
const up = async () => {
  for (const bin of [CF, VP]) if (!fs.existsSync(bin)) die(`${bin} がありません。vp install を実行してください`);
  const id = requestedRun ?? new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  if (!/^[\w-]+$/.test(id)) die("run ID に使えるのは英数字・_・- だけです");
  const p = paths(id);
  if (fs.existsSync(p.dir)) die(`${p.dir} は既にあります。別の --run を指定してください`);
  fs.mkdirSync(p.state, { recursive: true });
  fs.mkdirSync(p.evidence, { recursive: true });

  const [api, web, stub] = await Promise.all([freePort(), freePort(), freePort()]);
  const run = {
    id,
    apiUrl: `http://${HOST}:${api}`,
    webUrl: `http://${HOST}:${web}`,
    stubUrl: `http://${HOST}:${stub}`,
    head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim(),
    evidence: p.evidence,
    procs: [],
  };
  const save = () => fs.writeFileSync(p.file, JSON.stringify(run, null, 2));
  save();

  const start = (name, cmd, argv, opts) => {
    const log = fs.openSync(path.join(p.evidence, `${name}.log`), "a");
    const child = spawn(cmd, argv, { detached: true, stdio: ["ignore", log, log], ...opts });
    child.unref();
    if (!child.pid) throw new Error(`${name} を起動できません`);
    run.procs.push({ name, pid: child.pid, started: startedAt(child.pid) });
    save();
  };

  try {
    writeProject(p, {
      NATURE_TOKEN: "verify-nature-token",
      LINE_TOKEN: "verify-line-token",
      API_KEY,
      ALLOWED_ORIGINS: run.webUrl,
      VERIFY_RUN_ID: id,
      VERIFY_STUB_URL: run.stubUrl,
    });
    const { default: loadConfig } = await import(path.join(WORKERS, "cloudflare.config.ts"));
    const base = Math.floor(Date.now() / 60_000) * 60;
    const schema = fs.readFileSync(path.join(WORKERS, "src/schema.sql"), "utf8");
    const seed = fs.readFileSync(path.join(HERE, "seed.sql"), "utf8").replaceAll("__BASE__", String(base));
    const { DB } = loadConfig({ mode: "development", isPreview: false }).worker.env;
    cfLocal(p, ["d1", "raw", DB.id, "--sql", `${schema}\n${seed}`]);
    const last = query(p, "SELECT cum_raw FROM power_log ORDER BY ts DESC LIMIT 1")[0];
    fs.writeFileSync(p.meter, JSON.stringify({ watts: 777, ampere_x10: 78, cum_raw: last.cum_raw + 1 }));

    start("stub", process.execPath, [SELF, "__stub", String(stub), id], { cwd: p.dir });
    start("workers", CF, ["dev", "--host", HOST, "--port", String(api)], { cwd: p.project, env: cfEnv() });
    // シェルの環境変数は .env.local（本番 API を指すことがある）より優先される。
    start("dashboard", VP, ["dev", "--host", HOST, "--port", String(web), "--strictPort"], {
      cwd: DASHBOARD,
      env: { ...process.env, VITE_WORKERS_API_URL: run.apiUrl, VITE_API_KEY: "" },
    });

    const deadline = Date.now() + 30_000;
    let checks;
    do {
      await sleep(500);
      checks = await inspect(run);
    } while (checks.some((c) => !c.ok) && Date.now() < deadline);
    if (checks.some((c) => !c.ok)) throw new Error(`起動が完了しません: ${JSON.stringify(checks)}`);

    browser(run, ["open", run.webUrl]);
    browser(run, ["resize", "1280", "800"]);
    print({ run: id, webUrl: run.webUrl, apiUrl: run.apiUrl, evidence: p.evidence });
  } catch (e) {
    console.error(`verify: ${e.message}\n${e.stderr ?? ""}`);
    down(run);
    process.exit(1);
  }
};

const inspect = async (run) => {
  const check = async (name, fn) => {
    try {
      const detail = await fn();
      return { name, ok: detail !== false, detail };
    } catch (e) {
      return { name, ok: false, detail: e.message };
    }
  };
  const get = async (url) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!r.ok) throw new Error(`${url} → ${r.status}`);
    return r;
  };
  return Promise.all([
    ...run.procs.map((p) => check(`process:${p.name}`, () => isOurs(p) && `pid ${p.pid}`)),
    check("api は この run のもの", async () => (await (await get(`${run.apiUrl}/__verify`)).json()).run === run.id),
    check("api が計測値を返す", async () => {
      const rows = await (await get(`${run.apiUrl}/api/power/recent?minutes=1440`)).json();
      return rows.length > 0 && `${rows.length} rows`;
    }),
    check("dashboard は この run の API を見ている", async () => {
      await get(`${run.webUrl}/`);
      return (await (await get(`${run.webUrl}/src/hooks/usePowerData.ts`)).text()).includes(run.apiUrl);
    }),
    check("checkout は起動時と同じ commit", () => {
      const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
      return head === run.head && head.slice(0, 7);
    }),
  ]);
};

const down = (run) => {
  const p = paths(run.id);
  spawnSync("playwright-cli", [`-s=${session(run)}`, "close"], { cwd: p.dir, stdio: "ignore" });
  for (const proc of run.procs) {
    if (!isOurs(proc)) continue;
    process.kill(-proc.pid, "SIGTERM");
    for (let i = 0; i < 50 && isOurs(proc); i++) spawnSync("sleep", ["0.1"]);
    if (isOurs(proc)) process.kill(-proc.pid, "SIGKILL");
  }
  fs.rmSync(p.state, { recursive: true, force: true });
  fs.rmSync(path.join(p.dir, ".playwright-cli"), { recursive: true, force: true });
  fs.renameSync(p.file, path.join(p.evidence, "run.json"));
  print(`停止しました。証拠: ${p.evidence}`);
};

// ---- 操作と観測 ----
const session = (run) => `verify-${run.id}`;
const browser = (run, argv) => {
  const r = spawnSync("playwright-cli", [`-s=${session(run)}`, ...argv], {
    cwd: paths(run.id).dir,
    encoding: "utf8",
    env: { ...process.env, TZ: "Asia/Tokyo" },
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (r.error || r.status !== 0 || out.includes("### Error")) throw new Error(`playwright-cli ${argv[0]}: ${r.error?.message ?? out}`);
  return out;
};
const runCode = (run, code) => {
  const out = browser(run, ["run-code", code]);
  const m = /### Result\n([\s\S]*?)(?:\n### |$)/.exec(out);
  return m ? JSON.parse(m[1]) : undefined;
};

const click = (run, name) =>
  runCode(run, `async page => { await page.getByRole('button', { name: ${JSON.stringify(name)}, exact: true }).click({ timeout: 5000 }); }`);

/** 画面に見えている値だけを読む。読み込み中なら終わるまで待つ。 */
const uiState = (run) =>
  runCode(
    run,
    `async page => {
      await page.locator('.animate-pulse').waitFor({ state: 'detached', timeout: 15000 });
      return page.evaluate(() => {
        const text = (e) => e?.textContent.trim() ?? null;
        const buttons = [...document.querySelectorAll('button')];
        const cards = {};
        for (const label of ['消費電力量', 'ピーク電力', '平均電力', '電気代概算'])
          cards[label] = text([...document.querySelectorAll('p')].find((p) => text(p) === label)?.nextElementSibling);
        return {
          title: text(document.querySelector('h2')),
          cards,
          period: text(buttons.find((b) => b.className.includes('bg-red-500'))),
          disabled: buttons.filter((b) => b.disabled).map(text),
          autoRefresh: document.querySelector('input[type=checkbox]').checked,
          message: ['データを取得できませんでした', 'この期間の計測データがありません'].find((m) => document.body.innerText.includes(m)) ?? null,
          threshold: text([...document.querySelectorAll('svg text')].find((t) => /^\\d+W$/.test(text(t)) && t.getAttribute('fill') === '#f39c12')),
          chartDrawn: Boolean(document.querySelector('.recharts-area-curve')?.getAttribute('d')),
        };
      });
    }`,
  );

const capture = (run, name) => {
  if (!/^[\w-]+$/.test(name ?? "")) die("capture <英数字の名前>");
  const state = uiState(run);
  const base = path.join(run.evidence, name);
  fs.writeFileSync(`${base}.json`, JSON.stringify({ at: new Date().toISOString(), ...state }, null, 2));
  browser(run, ["snapshot", `--filename=evidence/${name}.aria.yml`]);
  browser(run, ["screenshot", `--filename=evidence/${name}.png`]);
  return { ...state, files: [`${base}.json`, `${base}.aria.yml`, `${base}.png`] };
};

/** ローカル D1 の SQLite を読み取り専用で開く。API を通らない第二の確認経路。 */
function query(p, sql) {
  const dir = path.join(p.project, ".cloudflare/state/v3/d1/miniflare-D1DatabaseObject");
  const file = fs.readdirSync(dir).find((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
  const db = new DatabaseSync(path.join(dir, file), { readOnly: true });
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

const record = (run, entry) =>
  fs.appendFileSync(
    path.join(run.evidence, "commands.jsonl"),
    `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`,
  );

const request = async (run, method, route, body, key) => {
  const headers = {};
  if (key) headers["X-Api-Key"] = API_KEY;
  if (body) headers["Content-Type"] = "application/json";
  const init = { method, headers };
  if (body) init.body = body;
  const r = await fetch(run.apiUrl + route, init);
  const text = await r.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // JSON でなければ本文をそのまま返す
  }
  return { status: r.status, body: parsed };
};

// ---- Nature Remo / LINE のスタブ ----
const serveStub = (port, id) => {
  const p = paths(id);
  http
    .createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      fs.appendFileSync(
        path.join(p.evidence, "outbound.jsonl"),
        `${JSON.stringify({ at: new Date().toISOString(), method: req.method, url: `https:/${req.url}`, body: decodeURIComponent(body) })}\n`,
      );
      res.setHeader("Content-Type", "application/json");
      if (req.url !== "/api.nature.global/1/appliances") return res.end("{}");
      const m = readJson(p.meter);
      const prop = (epc, val) => ({ epc, val: String(val) });
      const echonetlite_properties = [
        prop(231, m.watts), prop(232, m.ampere_x10), prop(224, m.cum_raw), prop(211, 1), prop(225, 1), prop(215, 6),
      ];
      res.end(JSON.stringify([{ id: "stub", type: "EL_SMART_METER", smart_meter: { echonetlite_properties } }]));
    })
    .listen(Number(port), HOST);
};

// ---- CLI ----
const commands = {
  up,
  down: () => down(currentRun()),
  async doctor() {
    const run = currentRun();
    const checks = await inspect(run);
    print({ run: run.id, webUrl: run.webUrl, apiUrl: run.apiUrl, evidence: run.evidence, checks });
    if (checks.some((c) => !c.ok)) process.exitCode = 1;
  },
  click: (name) => {
    const run = currentRun();
    click(run, name);
    record(run, { command: "click", name });
    print(uiState(run));
  },
  state: () => print(uiState(currentRun())),
  capture: (name) => print(capture(currentRun(), name)),
  browser: (...argv) => {
    const run = currentRun();
    print(browser(run, argv));
    record(run, { command: "browser", argv });
  },
  db: (sql) => {
    const run = currentRun();
    const rows = query(paths(run.id), sql);
    record(run, { command: "db", sql, rows: rows.slice(0, 20) });
    print(rows);
  },
  async api(...argv) {
    const noKey = argv.includes("--no-key");
    const [method, route, body] = argv.filter((a) => a !== "--no-key");
    const run = currentRun();
    const result = await request(run, method, route, body, !noKey);
    const { body: b } = result;
    record(run, { command: "api", method, route, noKey, status: result.status, body: Array.isArray(b) ? { rows: b.length, first: b[0], last: b.at(-1) } : b });
    print(result);
  },
  meter: (...pairs) => {
    const p = paths(currentRun().id);
    const next = readJson(p.meter);
    for (const pair of pairs) {
      const [k, v] = pair.split("=");
      if (!(k in next) || !Number.isInteger(Number(v))) die(`meter に指定できるのは ${Object.keys(next).join(", ")} の整数です`);
      next[k] = Number(v);
    }
    fs.writeFileSync(p.meter, JSON.stringify(next));
    print(next);
  },
  async cron(expr) {
    const run = currentRun();
    const result = await request(run, "GET", `/cdn-cgi/local/scheduled?cron=${encodeURIComponent(expr)}`);
    record(run, { command: "cron", expr, ...result });
    if (result.status !== 200) throw new Error(`cron を実行できません: ${JSON.stringify(result)}`);
    print(result);
  },
  r2: (key) => {
    const run = currentRun();
    const file = path.join(run.evidence, `r2-${key.replaceAll("/", "-")}`);
    fs.writeFileSync(file, cfLocal(paths(run.id), ["r2", "objects", "get", key, "--bucket-name", "energy-reports"]));
    const lines = fs.readFileSync(file, "utf8").split("\n");
    print({ file, dataRows: lines.length - 1, header: lines[0], first: lines[1], last: lines.at(-1) });
  },
  outbound: () => {
    const f = path.join(currentRun().evidence, "outbound.jsonl");
    print(fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim() : "(外部送信なし)");
  },
  __stub: serveStub,
};

const [name, ...rest] = args;
if (!commands[name]) die(`使い方: verify.mjs [--run <id>] <${Object.keys(commands).filter((c) => !c.startsWith("__")).join("|")}>`);
try {
  await commands[name](...rest);
} catch (e) {
  die(`${e.message}\n${e.stderr ?? ""}`);
}
