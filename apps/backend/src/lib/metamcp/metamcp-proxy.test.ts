import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListPromptsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ServerParameters } from "@repo/zod-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConnectedClient } from "./client";

vi.mock("@/utils/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

/** Upstream servers and namespace content the mocked modules read. */
const world = vi.hoisted(() => ({
  servers: {} as Record<string, unknown>,
  mappingServers: [] as unknown[],
  mappingTools: [] as unknown[],
  start: {} as Record<string, () => unknown>,
  connects: [] as Array<{ uuid: string; headers: unknown }>,
  config: { timeout: 60_000, resetOnProgress: true },
}));

vi.mock("../../db/index", () => ({ db: {} }));
vi.mock("@/db", () => ({ db: {} }));
vi.mock("../../db/repositories/namespaces.repo", () => ({
  namespacesRepository: { findByUuid: vi.fn(async () => undefined) },
}));
vi.mock("../../db/repositories/tools.repo", () => ({
  toolsRepository: { syncTools: vi.fn(async () => undefined) },
}));
vi.mock("../../db/repositories/mcp-server-snapshots.repo", () => ({
  mcpServerSnapshotsRepository: {
    findListedSince: vi.fn(async () => []),
    upsert: vi.fn(async () => undefined),
    deleteByServerUuid: vi.fn(async () => undefined),
  },
}));
vi.mock("@/db/repositories/mcp-request-audit-logs.repo", () => ({
  mcpRequestAuditLogsRepository: { create: vi.fn(async () => undefined) },
}));
vi.mock("../access/access.service", () => ({ accessService: {} }));
vi.mock("../access/namespace-composition", () => ({
  isServerAllowedInNamespace: vi.fn(async () => true),
}));
vi.mock("../admin-mcp/tools-registry", () => ({
  isExposedAdminToolName: () => false,
  getAdminToolsForMcp: () => [],
  executeAdminTool: vi.fn(),
}));
vi.mock("../config.service", () => ({
  configService: {
    getSessionLifetime: vi.fn(async () => null),
    getMcpTimeout: vi.fn(async () => world.config.timeout),
    getMcpMaxTotalTimeout: vi.fn(async () => 60_000),
    getMcpResetTimeoutOnProgress: vi.fn(
      async () => world.config.resetOnProgress,
    ),
  },
}));
vi.mock("./log-store", () => ({ metamcpLogStore: { addLog: vi.fn() } }));
vi.mock("./server-error-tracker", () => ({
  serverErrorTracker: {
    recordServerCrash: vi.fn(async () => undefined),
    isServerInErrorState: vi.fn(async () => false),
    resetServerErrorState: vi.fn(async () => undefined),
  },
}));
vi.mock("./fetch-metamcp", () => ({
  getMcpServers: vi.fn(async () => ({ ...world.servers })),
}));
vi.mock("./metamcp-middleware/namespace-tool-mappings", async (original) => {
  const actual =
    await original<
      typeof import("./metamcp-middleware/namespace-tool-mappings")
    >();
  return {
    ...actual,
    getNamespaceToolMappings: vi.fn(
      async () =>
        new actual.NamespaceToolMappings(
          world.mappingServers as never,
          world.mappingTools as never,
        ),
    ),
  };
});
vi.mock("./client", () => ({
  connectMetaMcpClient: vi.fn(async (params: ServerParameters) => {
    world.connects.push({ uuid: params.uuid, headers: params.headers });
    const upstream = world.start[params.uuid]() as McpServer;
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "metamcp", version: "1" });
    await Promise.all([
      upstream.connect(serverSide),
      client.connect(clientSide),
    ]);
    const connected: ConnectedClient = {
      client,
      cleanup: async () => {
        await client.close();
      },
    };
    return connected;
  }),
}));

import { mcpServerPool } from "./mcp-server-pool";
import type { CallerContext } from "./metamcp-middleware/functional-middleware";
import { createServer } from "./metamcp-proxy";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

type ToolRun = (extra: {
  signal: AbortSignal;
  _meta?: { progressToken?: string | number };
  sendNotification: (notification: never) => Promise<void>;
}) => Promise<string> | string;

/** An upstream server with tools answering with the text of `run`. */
function upstream(
  name: string,
  tools: Record<string, ToolRun>,
  extend?: (server: McpServer) => void,
) {
  return () => {
    const server = new McpServer({ name, version: "1.0.0" });
    for (const [tool, run] of Object.entries(tools)) {
      server.registerTool(tool, { description: tool }, async (extra) => ({
        content: [{ type: "text" as const, text: await run(extra as never) }],
      }));
    }
    extend?.(server);
    return server;
  };
}

function addServer(
  uuid: string,
  name: string,
  start: () => McpServer,
  options: {
    status?: "ACTIVE" | "INACTIVE";
    params?: Partial<ServerParameters>;
  } = {},
) {
  world.start[uuid] = start;
  world.servers[uuid] = {
    uuid,
    name,
    type: "STREAMABLE_HTTP",
    url: "http://upstream.test/mcp",
    headers: {},
    forward_headers: {},
    ...options.params,
  };
  world.mappingServers.push({ uuid, name, status: options.status ?? "ACTIVE" });
}

function mapTool(
  serverUuid: string,
  toolName: string,
  mapping: { status?: "ACTIVE" | "INACTIVE"; overrideName?: string } = {},
) {
  world.mappingTools.push({
    serverUuid,
    toolName,
    status: mapping.status ?? "ACTIVE",
    overrideName: mapping.overrideName ?? null,
    overrideTitle: null,
    overrideDescription: null,
    overrideAnnotations: null,
  });
}

let sessions = 0;
const opened: Array<() => Promise<void>> = [];

async function connect(
  headers?: Record<string, string>,
  context?: CallerContext,
): Promise<Client> {
  const { server, cleanup } = await createServer(
    "ns",
    `session-${++sessions}`,
    false,
    headers,
    context,
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  opened.push(async () => {
    await client.close();
    await cleanup();
  });
  return client;
}

const textOf = (result: unknown): string =>
  (result as { content: Array<{ text: string }> }).content[0].text;

beforeEach(() => {
  world.servers = {};
  world.mappingServers = [];
  world.mappingTools = [];
  world.start = {};
  world.connects = [];
  world.config = { timeout: 60_000, resetOnProgress: true };
});

afterEach(async () => {
  for (const close of opened.splice(0)) await close();
  for (const uuid of [A, B]) await mcpServerPool.cleanupIdleSession(uuid);
});

describe("tools of a namespace", () => {
  it("lists them in a stable order, prefixed by their server", async () => {
    addServer(A, "zeta", upstream("zeta", { one: () => "1", two: () => "2" }));
    addServer(B, "alpha", upstream("alpha", { one: () => "3" }));
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      "alpha__one",
      "zeta__one",
      "zeta__two",
    ]);
  });

  it("refuses a disabled tool under its override name", async () => {
    const cleanup = vi.fn(() => "wiped");
    addServer(A, "files", upstream("files", { cleanup }));
    mapTool(A, "cleanup", { status: "INACTIVE", overrideName: "wipe" });
    const client = await connect();

    expect((await client.listTools()).tools).toEqual([]);
    for (const name of ["files__wipe", "files__cleanup"]) {
      const result = await client.callTool({ name });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("inactive");
    }
    expect(cleanup).not.toHaveBeenCalled();
  });

  it("does not mix up the overrides of two servers", async () => {
    addServer(A, "docs", upstream("docs", { search: () => "docs search" }));
    addServer(B, "web", upstream("web", { find: () => "web find" }));
    mapTool(A, "search", { overrideName: "find" });
    mapTool(B, "find");
    const client = await connect();

    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["docs__find", "web__find"]);
    expect(textOf(await client.callTool({ name: "docs__find" }))).toBe(
      "docs search",
    );
    expect(textOf(await client.callTool({ name: "web__find" }))).toBe(
      "web find",
    );
  });

  it("stops serving a server removed from the namespace", async () => {
    addServer(A, "files", upstream("files", { read: () => "content" }));
    const client = await connect();
    await client.listTools();
    expect(textOf(await client.callTool({ name: "files__read" }))).toBe(
      "content",
    );

    world.mappingServers = [{ uuid: A, name: "files", status: "INACTIVE" }];
    world.servers = {};
    await expect(client.callTool({ name: "files__read" })).rejects.toThrow(
      "Unknown tool",
    );
  });
});

describe("tool search", () => {
  it("shows two tools, that reach only what the namespace exposes", async () => {
    const wipe = vi.fn(() => "wiped");
    addServer(A, "files", upstream("files", { read: () => "content", wipe }));
    mapTool(A, "read", { overrideName: "open" });
    mapTool(A, "wipe", { status: "INACTIVE" });
    const client = await connect(undefined, {
      endpointName: "files",
      toolSearch: true,
    });

    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      "search_tools",
      "call_tool",
    ]);
    const search = async (query: string) =>
      textOf(
        await client.callTool({ name: "search_tools", arguments: { query } }),
      );
    const call = (name: string) =>
      client.callTool({ name: "call_tool", arguments: { name } });

    expect(JSON.parse(await search("open")).tools).toMatchObject([
      { name: "files__open", inputSchema: { type: "object" } },
    ]);
    expect(await search("wipe")).not.toContain("files__wipe");
    expect(textOf(await call("files__open"))).toBe("content");
    expect(await call("files__wipe")).toMatchObject({ isError: true });
    expect(wipe).not.toHaveBeenCalled();
    // A client that knows a tool may still call it itself
    expect(textOf(await client.callTool({ name: "files__open" }))).toBe(
      "content",
    );
  });

  it("is not there unless the endpoint asks for it", async () => {
    addServer(A, "files", upstream("files", { read: () => "content" }));
    const client = await connect();
    await expect(
      client.callTool({ name: "search_tools", arguments: { query: "read" } }),
    ).rejects.toThrow("Invalid tool name");
  });
});

describe("tool calls", () => {
  it("never runs a tool twice because it timed out", async () => {
    const deploy = vi.fn(
      () => new Promise<string>((resolve) => setTimeout(resolve, 300, "done")),
    );
    addServer(A, "ops", upstream("ops", { deploy }));
    world.config.timeout = 50;
    const client = await connect();

    await expect(client.callTool({ name: "ops__deploy" })).rejects.toThrow(
      "timed out",
    );
    expect(deploy).toHaveBeenCalledTimes(1);
    expect(world.connects).toHaveLength(1);
  });

  it("reconnects when the server went away, with the client's own headers", async () => {
    let current: McpServer | undefined;
    const start = upstream("files", { read: () => "content" });
    addServer(
      A,
      "files",
      () => {
        current = start();
        return current;
      },
      { params: { forward_headers: { "x-token": "X-Token" } } },
    );
    const client = await connect({ "x-token": "token-of-this-client" });
    await client.callTool({ name: "files__read" });

    await current?.close();
    expect(textOf(await client.callTool({ name: "files__read" }))).toBe(
      "content",
    );
    expect(world.connects.map(({ headers }) => headers)).toEqual([
      { "X-Token": "token-of-this-client" },
      { "X-Token": "token-of-this-client" },
    ]);
  });

  it("passes the client's cancellation on to the server", async () => {
    let cancelled = false;
    let started: () => void = () => {};
    const running = new Promise<void>((resolve) => (started = resolve));
    addServer(
      A,
      "ops",
      upstream("ops", {
        deploy: ({ signal }) =>
          new Promise<string>((resolve) => {
            started();
            signal.addEventListener("abort", () => {
              cancelled = true;
              resolve("cancelled");
            });
          }),
      }),
    );
    const client = await connect();
    const abort = new AbortController();
    const call = client.callTool({ name: "ops__deploy" }, undefined, {
      signal: abort.signal,
    });
    await running;
    abort.abort();
    await expect(call).rejects.toThrow();
    await vi.waitFor(() => expect(cancelled).toBe(true));
  });

  it("relays progress, which extends the timeout", async () => {
    addServer(
      A,
      "ops",
      upstream("ops", {
        deploy: async ({ _meta, sendNotification }) => {
          for (let progress = 1; progress <= 4; progress++) {
            await new Promise((resolve) => setTimeout(resolve, 40));
            await sendNotification({
              method: "notifications/progress",
              params: { progressToken: _meta?.progressToken, progress },
            } as never);
          }
          return "done";
        },
      }),
    );
    world.config.timeout = 100;
    const client = await connect();
    const seen: number[] = [];
    const result = await client.callTool({ name: "ops__deploy" }, undefined, {
      onprogress: ({ progress }) => seen.push(progress),
    });
    expect(textOf(result)).toBe("done");
    expect(seen).toEqual([1, 2, 3, 4]);
  });

  it("uses the new configuration of a server as soon as it changes", async () => {
    addServer(A, "files", upstream("files", { version: () => "1" }));
    const client = await connect();
    expect(textOf(await client.callTool({ name: "files__version" }))).toBe("1");

    world.start[A] = upstream("files", { version: () => "2" });
    await mcpServerPool.invalidateIdleSession(
      A,
      world.servers[A] as ServerParameters,
    );
    expect(textOf(await client.callTool({ name: "files__version" }))).toBe("2");
  });
});

describe("prompts and resources", () => {
  it("reads every page of the prompts", async () => {
    addServer(
      A,
      "docs",
      upstream("docs", {}, (server) => {
        server.registerPrompt("first", {}, () => ({ messages: [] }));
        server.server.setRequestHandler(ListPromptsRequestSchema, (request) =>
          request.params?.cursor
            ? { prompts: [{ name: "second" }] }
            : { prompts: [{ name: "first" }], nextCursor: "2" },
        );
      }),
    );
    const client = await connect();
    const { prompts, nextCursor } = await client.listPrompts();
    expect(prompts.map((prompt) => prompt.name)).toEqual([
      "docs__first",
      "docs__second",
    ]);
    expect(nextCursor).toBeUndefined();
  });

  it("reads resources and resource templates, listed before or not", async () => {
    addServer(
      A,
      "docs",
      upstream("docs", {}, (server) => {
        server.registerResource("index", "docs://index", {}, (uri) => ({
          contents: [{ uri: uri.href, text: "the index" }],
        }));
        server.registerResource(
          "page",
          new ResourceTemplate("docs://page/{id}", { list: undefined }),
          {},
          (uri, { id }) => ({
            contents: [{ uri: uri.href, text: `page ${String(id)}` }],
          }),
        );
      }),
    );
    const client = await connect();
    const read = async (uri: string) =>
      (await client.readResource({ uri })).contents[0];
    expect(await read("docs://page/7")).toMatchObject({ text: "page 7" });
    expect(await read("docs://index")).toMatchObject({ text: "the index" });
    await expect(read("docs://other")).rejects.toThrow("Unknown resource");
  });
});
