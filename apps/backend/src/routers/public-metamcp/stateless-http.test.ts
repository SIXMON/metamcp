import type { AddressInfo } from "node:net";

import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import express from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  createRequestHandlers: vi.fn(),
  servers: {} as Record<string, unknown>,
}));

vi.mock("../../lib/metamcp/metamcp-proxy", () => ({
  createRequestHandlers: mocks.createRequestHandlers,
  unifiedServerName: (uuid: string) => `metamcp-unified-${uuid}`,
}));
vi.mock("../../lib/metamcp/fetch-metamcp", () => ({
  getMcpServers: async () => mocks.servers,
}));
vi.mock("../../lib/admin-mcp/build-admin-tools-options", () => ({
  buildAdminToolsOptions: async () => undefined,
}));
vi.mock("../../lib/config.service", () => ({
  configService: { getSessionLifetime: async () => null },
}));
vi.mock("../../db/repositories/namespaces.repo", () => ({
  namespacesRepository: {
    findByUuid: async () => ({ description: "What this namespace is for" }),
  },
}));

import { publishListChanges } from "../../lib/metamcp/list-changes";
import { isStatelessRequest, serveStateless } from "./stateless-http";

const NAMESPACE = "00000000-0000-4000-8000-000000000001";
const VERSION = "2026-07-28";
let url: string;
let close: () => void;

beforeAll(async () => {
  const app = express();
  // Stands for the endpoint lookup and the authentication
  app.use((req, _res, next) => {
    const key = req.get("x-api-key");
    Object.assign(req, {
      endpointName: "team",
      namespaceUuid: NAMESPACE,
      endpoint: { enable_api_key_auth: true, enable_oauth: false },
      authMethod: key ? "api_key" : undefined,
      apiKeyUuid: key,
    });
    next();
  });
  app.all("/mcp", serveStateless);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  close = () => {
    server.closeAllConnections();
    server.close();
  };
});
afterAll(() => close());

beforeEach(() => {
  mocks.servers = {};
  mocks.createRequestHandlers
    .mockReset()
    .mockImplementation((_namespace: string, sessionId: string) => ({
      cleanup: vi.fn(async () => undefined),
      handlers: {
        "tools/list": async () => ({
          tools: [{ name: "srv__echo", inputSchema: { type: "object" } }],
        }),
        "tools/call": async (
          request: { params: { arguments?: Record<string, unknown> } },
          extra: { sendNotification: (message: unknown) => Promise<void> },
        ) => {
          await extra.sendNotification({
            method: "notifications/progress",
            params: { progressToken: 0, progress: 1, total: 2 },
          });
          return {
            content: [
              {
                type: "text",
                text: `${sessionId} ${JSON.stringify(request.params.arguments)}`,
              },
            ],
          };
        },
      },
    }));
});

async function connect(headers: Record<string, string>): Promise<Client> {
  const client = new Client(
    { name: "test", version: "1" },
    { versionNegotiation: { mode: { pin: VERSION } } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers },
    }),
  );
  return client;
}

interface Answer {
  result?: unknown;
  error?: { code: number; data?: unknown };
}
const answerOf = async (response: Response) =>
  (await response.json()) as Answer;

const textOf = (result: unknown): string =>
  (result as { content: { text: string }[] }).content[0].text;

/** A request written by hand, to send what the SDK would not. */
const send = (
  body: unknown,
  headers: Record<string, string> = {},
  method = "POST",
) =>
  fetch(url, {
    method,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": VERSION,
      ...headers,
    },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  });

const listTools = (version = VERSION) => ({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/list",
  params: {
    _meta: {
      "io.modelcontextprotocol/protocolVersion": version,
      "io.modelcontextprotocol/clientCapabilities": {},
    },
  },
});

describe("protocol 2026-07-28 on public endpoints", () => {
  it("recognizes its requests by their version", () => {
    const speaks = (version?: string) =>
      isStatelessRequest({
        headers: version ? { "mcp-protocol-version": version } : {},
      } as unknown as express.Request);
    expect(speaks("2026-07-28")).toBe(true);
    // Not ours, but not a client with a session either
    expect(speaks("2027-01-01")).toBe(true);
    expect(speaks("2025-11-25")).toBe(false);
    expect(speaks()).toBe(false);
    expect(speaks("zzz")).toBe(false);
  });

  it("answers without a handshake nor a session", async () => {
    const response = await send(listTools(), {
      "x-api-key": "k-raw",
      "mcp-method": "tools/list",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("mcp-session-id")).toBeNull();
    expect((await answerOf(response)).result).toMatchObject({
      resultType: "complete",
      ttlMs: 60_000,
      cacheScope: "private",
      tools: [{ name: "srv__echo" }],
    });
  });

  it("introduces the namespace", async () => {
    const client = await connect({ "x-api-key": "k-intro" });
    expect(client.getServerVersion()?.name).toBe(
      `metamcp-unified-${NAMESPACE}`,
    );
    expect(client.getInstructions()).toBe("What this namespace is for");
    await client.close();
  });

  it("calls a tool, with its progress", async () => {
    const client = await connect({ "x-api-key": "k-call" });
    const progress = vi.fn();
    const result = await client.callTool(
      { name: "srv__echo", arguments: { a: 1 } },
      { onprogress: progress },
    );
    expect(textOf(result)).toContain('{"a":1}');
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ progress: 1, total: 2 }),
    );
    await client.close();
  });

  it("keeps the connections of a caller, and never shares them", async () => {
    const call = async (headers: Record<string, string>) => {
      const client = await connect(headers);
      const text = textOf(await client.callTool({ name: "srv__echo" }));
      await client.close();
      return text.split(" ")[0];
    };
    const first = await call({ "x-api-key": "alice" });
    expect(await call({ "x-api-key": "alice" })).toBe(first);
    expect(await call({ "x-api-key": "bob" })).not.toBe(first);
    expect(mocks.createRequestHandlers).toHaveBeenCalledTimes(2);
  });

  it("separates the values of the headers given to the servers", async () => {
    mocks.servers = {
      "server-1": { forward_headers: { "x-tenant": "X-Tenant" } },
    };
    const call = async (headers: Record<string, string>) => {
      const client = await connect({ "x-api-key": "carol", ...headers });
      const text = textOf(await client.callTool({ name: "srv__echo" }));
      await client.close();
      return text.split(" ")[0];
    };
    const one = await call({ "x-tenant": "one" });
    expect(await call({ "x-tenant": "two" })).not.toBe(one);
    // A header no server receives makes no difference
    expect(await call({ "x-tenant": "one", "x-other": "1" })).toBe(one);
  });

  it("announces list changes to the clients that listen", async () => {
    const client = await connect({ "x-api-key": "k-listen" });
    const changed = new Promise<void>((resolve) =>
      client.setNotificationHandler("notifications/tools/list_changed", () =>
        resolve(),
      ),
    );
    const subscription = await client.listen({ toolsListChanged: true });
    publishListChanges("another-namespace");
    publishListChanges(NAMESPACE);
    await changed;
    await subscription.close();
    await client.close();
  });

  it("refuses versions it does not speak, and names its own", async () => {
    const response = await send(listTools("2027-01-01"), {
      "mcp-protocol-version": "2027-01-01",
      "mcp-method": "tools/list",
    });
    expect(response.status).toBe(400);
    expect((await answerOf(response)).error).toMatchObject({
      code: -32022,
      data: { supported: [VERSION] },
    });
  });

  it("refuses headers that contradict the body", async () => {
    const response = await send(listTools(), { "mcp-method": "tools/call" });
    expect(response.status).toBe(400);
    expect((await answerOf(response)).error?.code).toBe(-32020);
    expect(mocks.createRequestHandlers).not.toHaveBeenCalled();
  });

  it("has no stream to open with GET, nor session to DELETE", async () => {
    expect((await send(null, {}, "GET")).status).toBe(405);
    expect((await send(null, {}, "DELETE")).status).toBe(405);
  });
});
