import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import worker from "../src/index";
import { createDb, JST_MIDNIGHT } from "./db";

const KEY = "mcp-test-key";
const URL_WITH_QUERY = "https://worker.example/mcp?probe=query-marker";
let fixture: ReturnType<typeof createDb>;

beforeEach(() => {
  fixture = createDb();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  fixture.sqlite.close();
  vi.restoreAllMocks();
});

async function connect(headers: Record<string, string>) {
  const transport = new StreamableHTTPClientTransport(new URL(URL_WITH_QUERY), {
    requestInit: { headers: { ...headers, "User-Agent": "test-client" } },
    fetch: (input, init) =>
      worker.fetch(new Request(input, init), { DB: fixture.db, API_KEY: KEY }),
  });
  const client = new Client({ name: "energy-test", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

describe("MCP Worker", () => {
  it.each([
    { name: "キーなし", headers: new Headers(), API_KEY: KEY },
    {
      name: "キー不一致",
      headers: new Headers({ Authorization: "Bearer wrong-key" }),
      API_KEY: KEY,
    },
    { name: "binding 未設定", headers: new Headers({ "X-Api-Key": KEY }), API_KEY: undefined },
  ])("$name のリクエストを 401 にする", async ({ headers, API_KEY }) => {
    const result = await worker.fetch(new Request(URL_WITH_QUERY, { headers }), {
      API_KEY,
      DB: fixture.db,
    });
    expect(result.status).toBe(401);
    expect(result.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(fixture.statements).toEqual([]);
  });

  it("別のパスは認証に関係なく 404 にする", async () => {
    for (const headers of [undefined, { Authorization: `Bearer ${KEY}` }]) {
      const response = await worker.fetch(
        new Request("https://worker.example/other", { headers }),
        {
          DB: fixture.db,
          API_KEY: KEY,
        },
      );
      expect(response.status).toBe(404);
    }
    expect(fixture.statements).toEqual([]);
  });

  it.each([
    { header: "Authorization", value: `Bearer ${KEY}`, scheme: "bearer" },
    { header: "X-Api-Key", value: KEY, scheme: "x-api-key" },
  ])(
    "$header で認証して読み取り専用の get_overview を呼べる",
    async ({ header, value, scheme }) => {
      fixture.insert(JST_MIDNIGHT - 20_000, 100);
      fixture.insert(JST_MIDNIGHT + 90_000, 103, 1200);
      const allReadings = fixture.sqlite.prepare("SELECT * FROM power_log ORDER BY id");
      const before = allReadings.all();
      const client = await connect({ [header]: value });
      try {
        const { tools } = await client.listTools();
        expect(tools.map((tool) => tool.name)).toEqual(["get_overview"]);
        expect(tools[0].annotations).toMatchObject({ readOnlyHint: true });

        const result = await client.callTool({ name: "get_overview", arguments: {} });
        expect(result.isError).toBeFalsy();
        const [content] = result.content;
        if (content.type !== "text") throw new Error("Expected a text result");
        expect(JSON.parse(content.text)).toMatchObject({
          generated_at: "2026-03-10T00:01:30+09:00",
          current_watts: 1200,
          today: { total_kwh: 0.3, usual_kwh_by_now: null, difference_kwh: null },
          yesterday: { memos: [] },
        });
        expect(fixture.statements).not.toHaveLength(0);
        expect(fixture.statements.every((sql) => /^\s*(SELECT|WITH)\b/i.test(sql))).toBe(true);
        expect(allReadings.all()).toEqual(before);
        expect(console.log).toHaveBeenCalledWith(
          expect.objectContaining({
            scheme,
            path: "/mcp",
            rpc: expect.objectContaining({ method: "tools/call", tool: "get_overview" }),
          }),
        );
        const logs = JSON.stringify(vi.mocked(console.log).mock.calls);
        expect(logs).not.toContain(KEY);
        expect(logs).not.toContain("query-marker");
      } finally {
        await client.close();
      }
    },
  );

  it("空の power_log は日本語の MCP ツールエラーを返す", async () => {
    const client = await connect({ Authorization: `Bearer ${KEY}` });
    try {
      const result = await client.callTool({ name: "get_overview", arguments: {} });
      expect(result).toMatchObject({
        isError: true,
        content: [{ type: "text", text: "電力の計測記録がまだありません。" }],
      });
    } finally {
      await client.close();
    }
  });

  it("D1 の読み取りに失敗したら内部の情報を出さずに MCP ツールエラーを返す", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fixture.sqlite.exec("DROP TABLE power_log");
    const client = await connect({ Authorization: `Bearer ${KEY}` });
    try {
      const result = await client.callTool({ name: "get_overview", arguments: {} });
      expect(result).toMatchObject({
        isError: true,
        content: [{ type: "text", text: "電力の計測記録を読み取れませんでした。" }],
      });
      expect(console.error).toHaveBeenCalledOnce();
    } finally {
      await client.close();
    }
  });

  const post = (body: string) =>
    worker.fetch(
      new Request("https://worker.example/mcp", {
        method: "POST",
        headers: { Authorization: `Bearer ${KEY}` },
        body,
      }),
      { DB: fixture.db, API_KEY: KEY },
    );
  const result = async (message: object) => {
    const text = await (await post(JSON.stringify({ jsonrpc: "2.0", id: 1, ...message }))).text();
    return JSON.parse(text.replace("event: message\ndata: ", ""));
  };

  it.each([
    { requested: "2025-06-18", negotiated: "2025-06-18" },
    { requested: "2099-01-01", negotiated: "2025-11-25" },
  ])("initialize は $requested に $negotiated で応じる", async ({ requested, negotiated }) => {
    expect(
      await result({ method: "initialize", params: { protocolVersion: requested } }),
    ).toMatchObject({ id: 1, result: { protocolVersion: negotiated } });
  });

  it("扱えないリクエストを JSON-RPC のエラーにし、通知には 202 を返す", async () => {
    expect(await result({ method: "resources/list" })).toMatchObject({ error: { code: -32601 } });
    expect(await result({ method: "tools/call", params: { name: "other" } })).toMatchObject({
      error: { code: -32602 },
    });
    expect((await post("{")).status).toBe(400);
    expect((await post("[]")).status).toBe(400);
    const notification = await post('{"jsonrpc":"2.0","method":"notifications/initialized"}');
    expect(notification.status).toBe(202);
    expect(await notification.text()).toBe("");
    expect(fixture.statements).toEqual([]);
  });
});
