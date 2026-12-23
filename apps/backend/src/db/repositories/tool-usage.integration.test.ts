/**
 * Statistics of tool calls against a real, migrated Postgres database.
 * Run with: INTEGRATION_DATABASE_URL=... pnpm --filter backend test:integration
 */
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)("Usage of tools (integration)", async () => {
  const { db, pool } = await import("../index");
  const schema = await import("../schema");
  const { toolUsageRepository } = await import("./tool-usage.repo");

  const run = `usage${Date.now()}`;
  const HOUR = 3_600_000;
  const ago = (hours: number) => new Date(Date.now() - hours * HOUR);
  let namespace: string;
  let server: string;

  const usage = (
    period: "24h" | "7d" | "30d" | "90d",
    options: { everyone?: boolean; timeZone?: string } = {},
  ) =>
    toolUsageRepository.get(
      { period, namespaceUuid: namespace, timeZone: options.timeZone },
      {
        userId: run,
        everyone: options.everyone ?? true,
        namespaces: { ownerId: run, sharedUuids: [], organisation: false },
      },
    );

  beforeAll(async () => {
    await db
      .insert(schema.usersTable)
      .values({ id: run, name: run, email: `${run}@example.com` });
    const [{ uuid: serverUuid }] = await db
      .insert(schema.mcpServersTable)
      .values({ name: run, type: "STDIO", command: "npx", user_id: run })
      .returning();
    const [{ uuid: namespaceUuid }] = await db
      .insert(schema.namespacesTable)
      .values({ name: run, user_id: run })
      .returning();
    server = serverUuid;
    namespace = namespaceUuid;
    await db.insert(schema.endpointsTable).values({
      name: run,
      namespace_uuid: namespace,
      user_id: run,
    });
    await db
      .insert(schema.namespaceServerMappingsTable)
      .values({ namespace_uuid: namespace, mcp_server_uuid: server });
    const tools = await db
      .insert(schema.toolsTable)
      .values(
        ["read", "write", "renamed", "hidden", "never"].map((name) => ({
          name,
          description: "d".repeat(400),
          toolSchema: { type: "object" as const },
          mcp_server_uuid: server,
        })),
      )
      .returning();
    await db.insert(schema.namespaceToolMappingsTable).values(
      tools.map((tool) => ({
        namespace_uuid: namespace,
        tool_uuid: tool.uuid,
        mcp_server_uuid: server,
        status:
          tool.name === "hidden" ? ("INACTIVE" as const) : ("ACTIVE" as const),
        override_name: tool.name === "renamed" ? "shown" : null,
      })),
    );

    const call = (
      tool: string,
      hours: number,
      duration_ms: number,
      extra: Partial<typeof schema.mcpRequestAuditLogsTable.$inferInsert> = {},
    ) => ({
      endpoint_name: run,
      namespace_uuid: namespace,
      session_id: "s",
      auth_method: "api_key",
      api_key_user_id: run,
      mcp_server_uuid: server,
      mcp_server_name: run,
      tool_name: `${run}__${tool}`,
      status: "SUCCESS" as const,
      duration_ms,
      created_at: ago(hours),
      ...extra,
    });
    await db.insert(schema.mcpRequestAuditLogsTable).values([
      call("read", 1, 100),
      call("read", 2, 200),
      call("read", 3, 900, { status: "ERROR" }),
      // Under the name the server had before
      call("read", 4, 300, { tool_name: "former__read" }),
      call("shown", 5, 10),
      // Someone else's
      call("write", 6, 5_000, { api_key_user_id: null }),
      // In the 30 days, not in the last day
      call("write", 24 * 10, 50),
      call("read", 24 * 100, 50),
    ]);
  });

  afterAll(async () => {
    await db
      .delete(schema.mcpRequestAuditLogsTable)
      .where(eq(schema.mcpRequestAuditLogsTable.endpoint_name, run));
    await db
      .delete(schema.namespacesTable)
      .where(eq(schema.namespacesTable.user_id, run));
    await db
      .delete(schema.mcpServersTable)
      .where(inArray(schema.mcpServersTable.uuid, [server]));
    await db.delete(schema.usersTable).where(eq(schema.usersTable.id, run));
    await pool.end();
  });

  it("sums up the calls of the period and those just before", async () => {
    const day = await usage("24h");

    expect(day.summary).toEqual({
      calls: 6,
      errors: 1,
      medianMs: 250,
      p95Ms: expect.any(Number),
    });
    expect(day.summary.p95Ms).toBeGreaterThan(900);
    expect(day.previous).toMatchObject({ calls: 0, medianMs: null });
    // Recording did not start early enough to compare
    expect((await usage("90d")).previous).toBeNull();
  });

  it("counts each hour or day, the empty ones too", async () => {
    const day = await usage("24h");
    const month = await usage("30d", { timeZone: "Asia/Kolkata" });

    expect(day.series).toHaveLength(24);
    expect(month.series).toHaveLength(30);
    for (const { series, summary } of [day, month]) {
      const total = (key: "calls" | "errors") =>
        series.reduce((sum, bucket) => sum + bucket[key], 0);
      expect([total("calls"), total("errors")]).toEqual([
        summary.calls,
        summary.errors,
      ]);
    }
    // Days start at midnight where the user is: 18:30 UTC the day before
    expect(month.series[0].start.toISOString()).toMatch(/T18:30:00\.000Z$/);
  });

  it("falls back to UTC days for a zone the database does not know", async () => {
    const week = await usage("7d", { timeZone: "Mars/Olympus" });
    expect(week.series).toHaveLength(7);
    expect(week.series[0].start.toISOString()).toMatch(/T00:00:00\.000Z$/);
  });

  it("groups the calls by tool, across a renamed server", async () => {
    const { tools } = await usage("24h");
    expect(
      tools.map(({ toolName, calls, errors }) => [toolName, calls, errors]),
    ).toEqual([
      ["read", 4, 1],
      ["shown", 1, 0],
      ["write", 1, 0],
    ]);
    expect(tools[0]).toMatchObject({ serverUuid: server, serverName: run });
    expect(tools[0].lastCalledAt.getTime()).toBeCloseTo(ago(1).getTime(), -5);
  });

  it("lists the tools offered that nobody called", async () => {
    const [day] = (await usage("24h")).unused;
    // Neither the inactive tool, nor the one called under its other name
    expect(day).toMatchObject({ namespaceName: run, toolCount: 4 });
    expect(day.tools.map(({ toolName }) => toolName)).toEqual(["never"]);
    expect(day.tools[0].tokens).toBeGreaterThan(100);
  });

  it("shows a user their own calls only", async () => {
    const own = await usage("24h", { everyone: false });
    expect(own.everyone).toBe(false);
    expect(own.summary.calls).toBe(5);
    expect(own.unused[0].tools.map(({ toolName }) => toolName)).toEqual([
      "never",
      "write",
    ]);
  });
});
