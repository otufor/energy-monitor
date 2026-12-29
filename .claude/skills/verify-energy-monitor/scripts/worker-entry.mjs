// 検証専用のエントリ。本物の Worker をそのまま載せ、外部への fetch だけをローカルのスタブへ向ける。
import { env } from "cloudflare:workers";
import worker from "../../../../apps/workers/src/index";

const STUBBED_HOSTS = new Set(["api.nature.global", "notify-api.line.me"]);
const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const req = new Request(input, init);
  const url = new URL(req.url);
  if (!STUBBED_HOSTS.has(url.host)) throw new Error(`verify: blocked outbound fetch to ${url.host}`);
  return realFetch(`${env.VERIFY_STUB_URL}/${url.host}${url.pathname}`, {
    method: req.method,
    headers: req.headers,
    body: req.method === "GET" ? undefined : await req.text(),
  });
};

// apps/workers/.dev.vars の本物のトークンが読み込まれていたら何もしない。
const assertIsolated = (e) => {
  if (e.NATURE_TOKEN !== "verify-nature-token" || e.LINE_TOKEN !== "verify-line-token") {
    throw new Error("verify: real secrets are loaded, refusing to run");
  }
};

export default {
  fetch(req, e, ctx) {
    assertIsolated(e);
    if (new URL(req.url).pathname === "/__verify") return Response.json({ run: e.VERIFY_RUN_ID });
    return worker.fetch(req, e, ctx);
  },
  scheduled(event, e, ctx) {
    assertIsolated(e);
    return worker.scheduled(event, e, ctx);
  },
};
