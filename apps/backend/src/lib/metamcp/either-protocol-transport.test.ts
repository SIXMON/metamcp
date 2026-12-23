import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { toNodeHandler } from "@modelcontextprotocol/node";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  CallToolResultSchema,
  EmptyResultSchema,
  ListPromptsResultSchema,
  ListToolsResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  createMcpHandler,
  ProtocolError,
  Server,
} from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProcessManagedStdioTransport } from "../stdio-transport/process-managed-transport";
import {
  EitherProtocolTransport,
  processOf,
} from "./either-protocol-transport";

const cleanups: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface Seen {
  method: string | undefined;
  headers: IncomingHttpHeaders;
}

/** A remote server that only speaks 2026-07-28. */
async function modernServer(
  options: { token?: string; legacy?: "reject" | "stateless" } = {},
) {
  const seen: Seen[] = [];
  const cancelled = vi.fn();
  const handler = createMcpHandler(
    () => {
      const server = new Server(
        { name: "modern-http", version: "2.0.0" },
        {
          capabilities: { tools: { listChanged: true } },
          instructions: "Read me",
          cacheHints: { "tools/list": { ttlMs: 9_000, cacheScope: "public" } },
        },
      );
      server.setRequestHandler("tools/list", async () => ({
        tools: [
          {
            name: "deploy",
            inputSchema: {
              type: "object" as const,
              properties: {
                region: { type: "string", "x-mcp-header": "Region" },
              },
            },
            outputSchema: { type: "object" as const },
          },
        ],
      }));
      server.setRequestHandler("tools/call", async (request, ctx) => {
        const { name, arguments: args } = request.params;
        if (name === "slow") {
          await new Promise((_, reject) =>
            ctx.mcpReq.signal.addEventListener("abort", () => {
              cancelled();
              reject(new Error("cancelled"));
            }),
          );
        }
        if (name === "broken") {
          throw new ProtocolError(-32050, "It broke", { why: "reasons" });
        }
        const progressToken = ctx.mcpReq._meta?.progressToken;
        if (progressToken !== undefined) {
          await ctx.mcpReq.notify({
            method: "notifications/progress",
            params: { progressToken, progress: 1, total: 2 },
          });
        }
        return {
          content: [{ type: "text" as const, text: `done ${args?.region}` }],
          structuredContent: { ok: true },
        };
      });
      return server;
    },
    { legacy: options.legacy ?? "reject" },
  );
  const answer = toNodeHandler(handler);
  const http = createServer((req, res) => {
    seen.push({
      method: req.headers["mcp-method"] as string | undefined,
      headers: req.headers,
    });
    if (
      options.token &&
      req.headers.authorization !== `Bearer ${options.token}`
    ) {
      res.writeHead(401).end("no");
      return;
    }
    void answer(req, res);
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => {
    http.closeAllConnections();
    http.close();
  });
  const url = new URL(
    `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`,
  );
  return { url, seen, cancelled };
}

async function connect(url: URL, headers: Record<string, string> = {}) {
  const transport = EitherProtocolTransport.http(url, {
    fetch,
    requestInit: { headers },
  });
  const client = new Client({ name: "test", version: "1" });
  cleanups.push(() => client.close());
  await client.connect(transport);
  return { client, transport };
}

const callTool = (
  client: Client,
  name: string,
  options?: Parameters<Client["request"]>[2],
) =>
  client.request(
    { method: "tools/call", params: { name, arguments: { region: "eu" } } },
    CallToolResultSchema,
    options,
  );

describe("a server that only knows the 2026-07-28 protocol", () => {
  it("looks like any other server", async () => {
    const { url, seen } = await modernServer();
    const { client } = await connect(url, { "x-team": "ops" });

    expect(client.getServerVersion()).toMatchObject({
      name: "modern-http",
      version: "2.0.0",
    });
    expect(client.getInstructions()).toBe("Read me");
    // No subscription to changes: they are not translated
    expect(client.getServerCapabilities()).toEqual({ tools: {} });

    const tools = await client.request(
      { method: "tools/list" },
      ListToolsResultSchema,
    );
    expect(tools.tools.map((tool) => tool.name)).toEqual(["deploy"]);
    expect(tools).not.toHaveProperty("ttlMs");
    expect(tools).not.toHaveProperty("cacheScope");
    expect(tools).not.toHaveProperty("resultType");

    await client.request({ method: "ping" }, EmptyResultSchema);
    // The configured headers go with every request
    expect(seen.every(({ headers }) => headers["x-team"] === "ops")).toBe(true);
    expect(seen.map(({ method }) => method)).toEqual([
      undefined,
      "server/discover",
      "tools/list",
    ]);
  });

  it("calls tools, with their progress and the headers they ask for", async () => {
    const { url, seen } = await modernServer();
    const { client } = await connect(url);
    await client.request({ method: "tools/list" }, ListToolsResultSchema);
    const onprogress = vi.fn();
    const result = await callTool(client, "deploy", { onprogress });
    expect(result.content).toEqual([{ type: "text", text: "done eu" }]);
    expect(result.structuredContent).toEqual({ ok: true });
    expect(onprogress).toHaveBeenCalledWith(
      expect.objectContaining({ progress: 1, total: 2 }),
    );
    expect(seen.at(-1)?.headers["mcp-param-region"]).toBe("eu");
  });

  it("reports the errors of the server as they are", async () => {
    const { url } = await modernServer();
    const { client } = await connect(url);
    await expect(callTool(client, "broken")).rejects.toMatchObject({
      code: -32050,
      message: expect.stringContaining("It broke"),
      data: { why: "reasons" },
    });
    // The server has no prompts
    await expect(
      client.request({ method: "prompts/list" }, ListPromptsResultSchema),
    ).rejects.toMatchObject({ code: -32601 });
  });

  it("passes on a cancellation", async () => {
    const { url, cancelled } = await modernServer();
    const { client } = await connect(url);
    const abort = new AbortController();
    const call = callTool(client, "slow", { signal: abort.signal });
    setTimeout(() => abort.abort("enough"), 50);
    await expect(call).rejects.toThrow();
    await vi.waitFor(() => expect(cancelled).toHaveBeenCalled());
  });

  it("reports a refused token as the usual transport does", async () => {
    const { url } = await modernServer({ token: "secret" });
    await expect(connect(url)).rejects.toMatchObject({ code: 401 });
    const { client } = await connect(url, { authorization: "Bearer secret" });
    expect(client.getServerVersion()?.name).toBe("modern-http");
  });

  it("asks the same process again when the server is local", async () => {
    const process_ = new ProcessManagedStdioTransport({
      owner: "test",
      command: process.execPath,
      args: [path.join(import.meta.dirname, "fixtures/modern-server.mjs")],
      stderr: "pipe",
    });
    const transport = EitherProtocolTransport.stdio(process_);
    expect(processOf(transport)).toBe(process_);
    const closed = vi.fn();
    const client = new Client({ name: "test", version: "1" });
    client.onclose = closed;
    cleanups.push(() => transport.close());
    await client.connect(transport);
    const { pid } = process_;

    expect(client.getServerVersion()?.version).toBe("3.1.4");
    const result = await callTool(client, "pid");
    expect(result.content).toEqual([{ type: "text", text: String(pid) }]);

    // It dies: the client must know
    process.kill(Number(pid), "SIGKILL");
    await vi.waitFor(() => expect(closed).toHaveBeenCalled());
    await expect(callTool(client, "pid")).rejects.toThrow("Not connected");
  });
});

describe("a server that knows the handshake", () => {
  it("keeps being used with it", async () => {
    const { url, seen } = await modernServer({ legacy: "stateless" });
    const { client } = await connect(url);
    expect(client.getServerVersion()?.name).toBe("modern-http");
    expect(seen.some(({ method }) => method === "server/discover")).toBe(false);
  });

  it("reports its own refusal when it speaks neither", async () => {
    const http = createServer((_req, res) => {
      res.writeHead(400, { "content-type": "application/json" }).end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32602, message: "Go away" },
        }),
      );
    });
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => {
      http.closeAllConnections();
      http.close();
    });
    const { port } = http.address() as AddressInfo;
    await expect(
      connect(new URL(`http://127.0.0.1:${port}/mcp`)),
    ).rejects.toMatchObject({
      code: 400,
      message: expect.stringContaining("Go away"),
    });
  });
});
