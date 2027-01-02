// MCP (Streamable HTTP) のうち、状態を持たずツールを 1 つ返すのに必要な部分だけを実装する。
// 公式 SDK は初回の初期化だけで無料枠の CPU 上限 10 ms を超えるため使わない。

export type Tool = {
  definition: {
    name: string;
    title: string;
    description: string;
    inputSchema: { type: "object"; properties: Record<string, never> };
    annotations: { readOnlyHint: boolean; openWorldHint: boolean };
  };
  call: () => Promise<{ text: string; isError?: true }>;
};

export type RpcMessage = {
  id?: string | number;
  method: string;
  params?: { name?: unknown; protocolVersion?: unknown; clientInfo?: { name?: unknown } };
};

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function parseMessage(body: unknown): RpcMessage | null {
  if (!isObject(body) || typeof body.method !== "string") return null;
  const { id, method, params } = body;
  if (id !== undefined && typeof id !== "string" && typeof id !== "number") return null;
  return { id, method, params: isObject(params) ? params : undefined };
}

export const rpcError = (code: number, message: string, status: number): Response =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status });

export async function respond(
  message: RpcMessage,
  serverInfo: { name: string; version: string },
  tool: Tool,
): Promise<Response> {
  const { id, method, params } = message;
  if (id === undefined) return new Response(null, { status: 202 }); // 通知には本文を返さない

  const reply = (payload: { result: unknown } | { error: { code: number; message: string } }) =>
    new Response(
      `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, ...payload })}\n\n`,
      { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } },
    );

  switch (method) {
    case "initialize": {
      const requested = PROTOCOL_VERSIONS.find((version) => version === params?.protocolVersion);
      return reply({
        result: {
          protocolVersion: requested ?? PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo,
        },
      });
    }
    case "ping":
      return reply({ result: {} });
    case "tools/list":
      return reply({ result: { tools: [tool.definition] } });
    case "tools/call": {
      if (params?.name !== tool.definition.name) {
        return reply({ error: { code: -32602, message: "Unknown tool" } });
      }
      const { text, isError } = await tool.call();
      return reply({ result: { content: [{ type: "text", text }], isError } });
    }
    default:
      return reply({ error: { code: -32601, message: "Method not found" } });
  }
}
