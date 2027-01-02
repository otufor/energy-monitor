import { timingSafeEqual } from "node:crypto";
import { parseMessage, respond, rpcError, type RpcMessage, type Tool } from "./mcp";
import { buildOverview } from "./overview";
import { readSnapshot } from "./store";

type Env = { DB: D1Database; API_KEY?: string };

const PATH = "/mcp";
const SERVER_INFO = { name: "energy-monitor-mcp", version: "0.1.0" };

async function sameKey(given: string, key: string): Promise<boolean> {
  const hash = (value: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const [provided, expected] = await Promise.all([hash(given), hash(key)]);
  return timingSafeEqual(new Uint8Array(provided), new Uint8Array(expected));
}

const overviewTool = (db: D1Database): Tool => ({
  definition: {
    name: "get_overview",
    title: "自宅の電力のまとめ",
    description:
      "自宅の実測値を返す。現在の瞬時電力 (W)、今日の1時間ごとの使用量 (kWh) と普段との差、昨日の合計とピーク、直近24時間・7日・30日の集計を含む。7d の three_hour_blocks は各日の3時間ごと、hourly_by_day は直近30日の各日の1時間ごとの使用量。計測の分解能は 0.1 kWh。generated_at は最後に計測した日本時間。null は欠測。",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async call() {
    try {
      const snapshot = await readSnapshot(db);
      return snapshot
        ? { text: JSON.stringify(buildOverview(snapshot)) }
        : { text: "電力の計測記録がまだありません。", isError: true };
    } catch (error) {
      console.error(error);
      return { text: "電力の計測記録を読み取れませんでした。", isError: true };
    }
  },
});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const isMcpPath = new URL(request.url).pathname === PATH;
    const bearer = request.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    const provided = bearer ?? request.headers.get("X-Api-Key");
    let message: RpcMessage | null = null;

    const handle = async (): Promise<Response> => {
      if (!isMcpPath) return new Response("Not found", { status: 404 });
      if (!env.API_KEY || !provided || !(await sameKey(provided, env.API_KEY))) {
        return new Response("Unauthorized", {
          status: 401,
          headers: { "WWW-Authenticate": "Bearer" },
        });
      }
      if (request.method !== "POST") {
        return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
      }
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return rpcError(-32700, "Parse error", 400);
      }
      message = parseMessage(body);
      if (!message) return rpcError(-32600, "Invalid Request", 400);
      return respond(message, SERVER_INFO, overviewTool(env.DB));
    };

    const response = await handle();
    const rpc = message as RpcMessage | null;
    // 鍵とクエリ文字列は記録しない。
    console.log({
      path: isMcpPath ? PATH : null,
      verb: request.method,
      scheme: bearer ? "bearer" : provided ? "x-api-key" : "none",
      rpc: rpc && {
        method: rpc.method,
        tool: rpc.params?.name,
        client: rpc.params?.clientInfo?.name,
      },
      status: response.status,
      ua: request.headers.get("User-Agent"),
    });
    return response;
  },
};
