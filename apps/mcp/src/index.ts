import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import { buildOverview } from "./overview";
import { readSnapshot } from "./store";

type Env = { DB: D1Database; API_KEY?: string };

const PATH = "/mcp";
const TOOL = "get_overview";

async function sameKey(given: string, key: string): Promise<boolean> {
  const hash = (value: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const [provided, expected] = await Promise.all([hash(given), hash(key)]);
  return timingSafeEqual(new Uint8Array(provided), new Uint8Array(expected));
}

function createServer(db: D1Database) {
  const server = new McpServer({ name: "energy-monitor-mcp", version: "0.1.0" });
  server.registerTool(
    TOOL,
    {
      title: "自宅の電力のまとめ",
      description:
        "自宅の実測値を返す。現在の瞬時電力 (W)、今日の1時間ごとの使用量 (kWh) と普段との差、昨日の合計とピーク、直近24時間・7日・30日の集計を含む。7d の three_hour_blocks は各日の3時間ごとの使用量。計測の分解能は 0.1 kWh。generated_at は最後に計測した日本時間。null は欠測。",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const snapshot = await readSnapshot(db);
      if (!snapshot) {
        return {
          isError: true,
          content: [{ type: "text", text: "電力の計測記録がまだありません。" }],
        };
      }
      return { content: [{ type: "text", text: JSON.stringify(buildOverview(snapshot)) }] };
    },
  );
  return server;
}

const rpcLogFields = z.object({
  method: z.string().optional(),
  params: z
    .object({
      name: z.string().optional(),
      clientInfo: z.object({ name: z.string().optional() }).optional(),
    })
    .optional(),
});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const isMcpPath = new URL(request.url).pathname === PATH;
    const bearer = request.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    const apiKeyHeader = request.headers.get("X-Api-Key");
    const provided = bearer ?? apiKeyHeader;
    const key = env.API_KEY;
    const authorized = Boolean(isMcpPath && key && provided && (await sameKey(provided, key)));

    const redact = (value: string | null | undefined) =>
      key && value ? value.replaceAll(key, "[redacted]") : value;
    let rpc = null;
    if (authorized && request.method === "POST") {
      const body = rpcLogFields.safeParse(
        await request
          .clone()
          .json()
          .catch(() => null),
      );
      if (body.success) {
        rpc = {
          method: redact(body.data.method),
          tool: redact(body.data.params?.name),
          client: redact(body.data.params?.clientInfo?.name),
        };
      }
    }

    const response = !isMcpPath
      ? new Response("Not found", { status: 404 })
      : authorized
        ? await createMcpHandler(() => createServer(env.DB)).fetch(request)
        : new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": "Bearer" } });

    console.log({
      path: isMcpPath ? PATH : null,
      verb: redact(request.method),
      scheme: bearer ? "bearer" : apiKeyHeader ? "x-api-key" : "none",
      ok: authorized,
      rpc,
      status: response.status,
      ua: redact(request.headers.get("User-Agent")),
    });
    return response;
  },
};
