import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { ServerParameters } from "@repo/zod-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConnectedClient } from "./client";

vi.mock("@/utils/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../config.service", () => ({
  configService: { getSessionLifetime: vi.fn(async () => null) },
}));
vi.mock("./log-store", () => ({ metamcpLogStore: { addLog: vi.fn() } }));
vi.mock("./server-error-tracker", () => ({
  serverErrorTracker: {
    recordServerCrash: vi.fn(async () => undefined),
    isServerInErrorState: vi.fn(async () => false),
    resetServerErrorState: vi.fn(async () => undefined),
  },
}));

type FakeClient = ConnectedClient & {
  closed: boolean;
  ping: ReturnType<typeof vi.fn>;
};

const { connected } = vi.hoisted(() => ({ connected: [] as FakeClient[] }));

vi.mock("./client", () => ({
  connectMetaMcpClient: vi.fn(async () => {
    const ping = vi.fn(async () => ({}));
    const fake: FakeClient = {
      closed: false,
      ping,
      client: { ping } as unknown as ConnectedClient["client"],
      cleanup: vi.fn(async () => {
        fake.closed = true;
      }),
    };
    connected.push(fake);
    return fake;
  }),
}));

import {
  McpServerPool,
  McpServerPoolOptions,
  poolOptionsFromEnv,
} from "./mcp-server-pool";

const TTL = 60_000;

const params = (
  uuid: string,
  extra: Partial<ServerParameters> = {},
): ServerParameters =>
  ({
    uuid,
    name: uuid,
    type: "STDIO",
    command: "server",
    args: [],
    ...extra,
  }) as ServerParameters;

const pools: McpServerPool[] = [];

function makePool(options: Partial<McpServerPoolOptions> = {}): McpServerPool {
  const pool = new McpServerPool({
    warmPool: false,
    connectionIdleTtlMs: TTL,
    maxTotalConnections: 100,
    maxConnectionsPerServer: 5,
    ...options,
  });
  pools.push(pool);
  return pool;
}

/** Lets fire-and-forget promise chains (background idle creation) settle. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
}

function later(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T09:00:00Z"));
  connected.length = 0;
});

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.cleanupAll()));
  vi.useRealTimers();
});

describe("McpServerPool on demand (default)", () => {
  it("opens connections on first use and starts no spare", async () => {
    const pool = makePool();

    const first = await pool.getSession("s1", "a", params("a"));
    await flush();
    expect(connected).toHaveLength(1);
    expect(pool.getPoolStatus()).toMatchObject({ idle: 0, active: 1 });

    // The ended session's connection is parked for the next client
    await pool.cleanupSession("s1");
    expect(first?.cleanup).not.toHaveBeenCalled();
    expect(pool.getPoolStatus()).toMatchObject({ idle: 1, active: 0 });

    const second = await pool.getSession("s2", "a", params("a"));
    await flush();
    expect(second).toBe(first);
    expect(connected).toHaveLength(1);
    expect(pool.getPoolStatus()).toMatchObject({ idle: 0, active: 1 });
  });

  it("closes a parked connection nobody took within the TTL", async () => {
    const pool = makePool();
    await pool.getSession("s1", "a", params("a"));
    await pool.cleanupSession("s1");

    later(TTL - 1000);
    await pool.reapIdleConnections();
    expect(connected[0].closed).toBe(false);

    later(2000);
    await pool.reapIdleConnections();
    expect(connected[0].closed).toBe(true);
    expect(pool.getPoolStatus()).toMatchObject({ idle: 0, active: 0 });
  });

  it("releases the connections a session stopped using and gives them back on its next request", async () => {
    const pool = makePool();
    const a = await pool.getSession("s1", "a", params("a"));
    const b = await pool.getSession("s1", "b", params("b"));

    later(TTL / 2);
    expect(pool.getActiveConnection("s1", "a")).toBe(a);
    later(TTL / 2 + 1000);
    await pool.reapIdleConnections();

    // b was unused for longer than the TTL: parked, not closed (no spare yet)
    expect(pool.getActiveConnection("s1", "b")).toBeUndefined();
    expect(pool.getActiveConnection("s1", "a")).toBe(a);
    expect(b?.cleanup).not.toHaveBeenCalled();
    expect(pool.getPoolStatus().idleServerUuids).toEqual(["b"]);

    // The session gets it back without a new connection
    expect(await pool.getSession("s1", "b", params("b"))).toBe(b);
    expect(connected).toHaveLength(2);
  });

  it("never releases a connection while a request of its session is in flight", async () => {
    const pool = makePool();
    const a = await pool.getSession("s1", "a", params("a"));

    const call = deferred();
    const request = pool.trackRequest("s1", async () => {
      pool.getActiveConnection("s1", "a");
      await call.promise;
    });

    later(3 * TTL);
    await pool.reapIdleConnections();
    expect(pool.getActiveConnection("s1", "a")).toBe(a);

    // A connection used by a request counts as used until it ends
    later(3 * TTL);
    call.resolve();
    await request;
    later(TTL - 1000);
    await pool.reapIdleConnections();
    expect(pool.getActiveConnection("s1", "a")).toBe(a);
  });

  it("keeps connections until their session ends when the TTL is 0", async () => {
    const pool = makePool({ connectionIdleTtlMs: 0 });
    const a = await pool.getSession("s1", "a", params("a"));
    await pool.getSession("s2", "b", params("b"));
    await pool.cleanupSession("s2");

    later(24 * 60 * 60 * 1000);
    await pool.reapIdleConnections();
    expect(pool.getActiveConnection("s1", "a")).toBe(a);
    expect(pool.getPoolStatus()).toMatchObject({ idle: 1, active: 1 });
  });

  it("closes a dead parked connection without starting another one", async () => {
    const pool = makePool({ connectionIdleTtlMs: 10 * TTL });
    await pool.getSession("s1", "a", params("a"));
    await pool.cleanupSession("s1");
    connected[0].ping.mockRejectedValue(new Error("Not connected"));

    await vi.advanceTimersByTimeAsync(60_000);

    expect(connected[0].closed).toBe(true);
    expect(connected).toHaveLength(1);
    expect(pool.getPoolStatus()).toMatchObject({ idle: 0, active: 0 });
  });

  it("keeps a parked connection whose server does not implement ping", async () => {
    const pool = makePool();
    await pool.getSession("a", "s1", params("s1"));
    await pool.cleanupSession("a");
    connected[0].ping.mockRejectedValue(
      new McpError(ErrorCode.MethodNotFound, "Method not found"),
    );
    await vi.advanceTimersByTimeAsync(TTL - 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(connected[0].ping).toHaveBeenCalled();
    expect(connected[0].closed).toBe(false);
  });

  it("does not open connections when a server is created or changed", async () => {
    const pool = makePool();
    await pool.ensureIdleSessionForNewServer("a", params("a"));
    expect(connected).toHaveLength(0);

    await pool.getSession("s1", "b", params("b"));
    await pool.cleanupSession("s1");
    await pool.invalidateIdleSession("b", params("b", { command: "new" }));
    expect(connected[0].closed).toBe(true);
    expect(connected).toHaveLength(1);
  });

  it("never parks a connection opened with a client's forwarded headers", async () => {
    const pool = makePool();
    const withHeaders = params("fh", {
      forward_headers: { "x-user-token": "Authorization" },
    });

    const client = await pool.getSession("s1", "fh", withHeaders);
    await pool.cleanupSession("s1");

    expect(client?.cleanup).toHaveBeenCalled();
    expect(pool.getPoolStatus()).toMatchObject({ idle: 0, active: 0 });
  });
});

describe("McpServerPool per-server cap", () => {
  it("never hands a connection opened with a client's headers to another client", async () => {
    const pool = makePool({ maxConnectionsPerServer: 1 });
    const server = params("s1", {
      type: "STREAMABLE_HTTP",
      forward_headers: { Authorization: "Authorization" },
    });

    const a = await pool.getSession("client-a", "s1", server);
    const b = await pool.getSession("client-b", "s1", server);
    expect(b).not.toBe(a);
    expect((a as FakeClient).closed).toBe(true);

    // The holder is busy: a second connection rather than a shared one
    const gate = deferred();
    const busy = pool.trackRequest("client-b", () => gate.promise);
    const c = await pool.getSession("client-c", "s1", server);
    expect(c).not.toBe(b);
    expect((b as FakeClient).closed).toBe(false);
    gate.resolve();
    await busy;
  });

  it("takes over the connection of the least recently active session instead of sharing it", async () => {
    const pool = makePool({ maxConnectionsPerServer: 2 });
    const first = await pool.getSession("s1", "a", params("a"));
    later(1000);
    await pool.getSession("s2", "a", params("a"));
    later(1000);

    const third = await pool.getSession("s3", "a", params("a"));

    expect(third).toBe(first);
    expect(connected).toHaveLength(2);
    expect(pool.getActiveConnection("s1", "a")).toBeUndefined();

    // s1 opens one again on its next request (taking over s2's)
    later(1000);
    expect(await pool.getSession("s1", "a", params("a"))).toBe(connected[1]);
  });

  it("shares a connection only while every holder is busy, and never closes it under another session", async () => {
    const pool = makePool({ maxConnectionsPerServer: 2 });
    const first = await pool.getSession("s1", "a", params("a"));
    later(1000);
    await pool.getSession("s2", "a", params("a"));

    const busy = deferred();
    const requests = [
      pool.trackRequest("s1", () => busy.promise),
      pool.trackRequest("s2", () => busy.promise),
    ];

    const shared = await pool.getSession("s3", "a", params("a"));
    expect(shared).toBe(first);
    expect(connected).toHaveLength(2);

    // s3 ends while s1 still uses the shared connection
    await pool.cleanupSession("s3");
    expect(first?.cleanup).not.toHaveBeenCalled();
    expect(pool.getPoolStatus().idle).toBe(0);
    expect(pool.getActiveConnection("s1", "a")).toBe(first);

    busy.resolve();
    await Promise.all(requests);
  });
});

describe("McpServerPool bursts", () => {
  it("keeps to the caps when many clients connect at once", async () => {
    const pool = makePool({ maxConnectionsPerServer: 3 });
    const clients = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        pool.getSession(`client-${i}`, "s1", params("s1")),
      ),
    );
    expect(clients.every(Boolean)).toBe(true);
    expect(connected).toHaveLength(3);
  });

  it("opens one connection for the concurrent requests of a session", async () => {
    const pool = makePool();
    const [a, b] = await Promise.all([
      pool.getSession("a", "s1", params("s1")),
      pool.getSession("a", "s1", params("s1")),
    ]);
    expect(a).toBe(b);
    expect(connected).toHaveLength(1);
  });

  it("closes a parked connection to make room under the total cap", async () => {
    const pool = makePool({ maxTotalConnections: 2 });
    await pool.getSession("a", "s1", params("s1"));
    await pool.cleanupSession("a");
    await pool.getSession("b", "s2", params("s2"));
    expect(await pool.getSession("c", "s3", params("s3"))).toBeDefined();
    expect(connected[0].closed).toBe(true);
    // Everything left is in use
    expect(await pool.getSession("d", "s4", params("s4"))).toBeUndefined();
  });

  it("does not keep a connection for a session that ended meanwhile", async () => {
    const pool = makePool();
    const opening = pool.getSession("a", "s1", params("s1"));
    await pool.cleanupSession("a");
    expect(await opening).toBeUndefined();
    expect(pool.getActiveSessionIds()).toEqual([]);
    expect(pool.getPoolStatus().idle).toBe(1);
  });
});

describe("McpServerPool when a server changes", () => {
  it("lets running requests finish, then closes the old connection", async () => {
    const pool = makePool();
    const old = (await pool.getSession("a", "s1", params("s1"))) as FakeClient;
    const gate = deferred();
    const running = pool.trackRequest("a", () => gate.promise);

    const changed = params("s1", { args: ["pkg@2.0.0"] });
    await pool.invalidateIdleSession("s1", changed);
    expect(old.closed).toBe(false);

    // The next request of the same session already gets the new one
    const fresh = await pool.getSession("a", "s1", changed);
    expect(fresh).not.toBe(old);
    expect(old.closed).toBe(false);

    gate.resolve();
    await running;
    await flush();
    expect(old.closed).toBe(true);
    expect((fresh as FakeClient).closed).toBe(false);
  });

  it("closes the connections of sessions that are not busy at once", async () => {
    const pool = makePool();
    await pool.getSession("a", "s1", params("s1"));
    await pool.getSession("b", "s1", params("s1"));
    await pool.getSession("b", "s2", params("s2"));
    await pool.invalidateIdleSession("s1", params("s1"));
    await flush();
    expect(connected.map((client) => client.closed)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("never parks a connection of a previous configuration", async () => {
    const pool = makePool();
    const withHeaders = params("s1", {
      type: "STREAMABLE_HTTP",
      forward_headers: { "x-token": "X-Token" },
    });
    await pool.getSession("a", "s1", withHeaders);
    const gate = deferred();
    const running = pool.trackRequest("a", () => gate.promise);
    // forward_headers removed: the connection still carries A's token
    const plain = params("s1", { type: "STREAMABLE_HTTP" });
    await pool.invalidateIdleSession("s1", plain);
    await pool.cleanupSession("a");
    gate.resolve();
    await running;
    expect(connected[0].closed).toBe(true);
    expect(await pool.getSession("b", "s1", plain)).toBe(connected[1]);
  });
});

describe("McpServerPool crashes", () => {
  it("only drops the connection whose process crashed", async () => {
    const pool = makePool();
    const a = (await pool.getSession("a", "s1", params("s1"))) as FakeClient;
    const b = (await pool.getSession("b", "s1", params("s1"))) as FakeClient;
    await pool.handleServerCrash("s1", 1, null, a);
    expect(a.closed).toBe(true);
    expect(b.closed).toBe(false);
    expect(pool.getActiveConnection("a", "s1")).toBeUndefined();
    expect(pool.getActiveConnection("b", "s1")).toBe(b);
  });

  it("leaves the busy sessions of a server alone when one lost its own", async () => {
    const pool = makePool();
    const http = params("s1", { type: "STREAMABLE_HTTP" });
    const [a, b, c] = (await Promise.all(
      ["a", "b", "c"].map((id) => pool.getSession(id, "s1", http)),
    )) as FakeClient[];
    const gate = deferred();
    const busy = pool.trackRequest("b", () => gate.promise);
    await pool.invalidateServerConnection("a", "s1");
    expect([a.closed, b.closed, c.closed]).toEqual([true, false, true]);
    gate.resolve();
    await busy;
  });
});

describe("McpServerPool warm pool", () => {
  it("keeps a spare ready, replaced as soon as a client takes it", async () => {
    const pool = makePool({ warmPool: true });
    await pool.ensureIdleSessions({ a: params("a") });
    expect(connected).toHaveLength(1);

    const taken = await pool.getSession("s1", "a", params("a"));
    await flush();
    expect(taken).toBe(connected[0]);
    expect(connected).toHaveLength(2);
    expect(pool.getPoolStatus()).toMatchObject({ idle: 1, active: 1 });

    // Unused connections of sessions are still released; the spare stays
    later(2 * TTL);
    await pool.reapIdleConnections();
    expect(connected[0].closed).toBe(true);
    expect(connected[1].closed).toBe(false);
    expect(pool.getPoolStatus()).toMatchObject({ idle: 1, active: 0 });
  });
});

describe("poolOptionsFromEnv", () => {
  it("defaults to connections on demand, closed after 15 minutes unused", () => {
    expect(poolOptionsFromEnv({})).toEqual({
      warmPool: false,
      connectionIdleTtlMs: 15 * 60 * 1000,
      maxTotalConnections: 100,
      maxConnectionsPerServer: 5,
    });
  });

  it("reads overrides and ignores invalid values", () => {
    expect(
      poolOptionsFromEnv({
        MCP_WARM_POOL: "true",
        MCP_CONNECTION_IDLE_TTL: "0",
        MAX_CONNECTIONS_PER_SERVER: "2",
        MAX_TOTAL_CONNECTIONS: "many",
      }),
    ).toEqual({
      warmPool: true,
      connectionIdleTtlMs: 0,
      maxTotalConnections: 100,
      maxConnectionsPerServer: 2,
    });
  });
});
