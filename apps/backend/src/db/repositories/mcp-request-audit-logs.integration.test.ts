/**
 * Audit logs of MCP requests against a real, migrated Postgres database.
 * Run with: INTEGRATION_DATABASE_URL=... pnpm --filter backend test:integration
 */
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)("Audit logs (integration)", async () => {
  const { db, pool } = await import("../index");
  const { mcpRequestAuditLogsTable: table, mcpServersTable } =
    await import("../schema");
  const { mcpRequestAuditLogsRepository } =
    await import("./mcp-request-audit-logs.repo");

  const endpoint = `retention${Date.now()}`;
  const call = (created_at: string) => ({
    endpoint_name: endpoint,
    session_id: "s",
    auth_method: "none",
    tool_name: "server__tool",
    status: "SUCCESS" as const,
    duration_ms: 12,
    created_at: new Date(created_at),
  });

  afterAll(async () => {
    await db.delete(table).where(eq(table.endpoint_name, endpoint));
    await pool.end();
  });

  it("removes the entries past the retention period, in batches", async () => {
    // Older than anything the other tests write
    await db
      .insert(table)
      .values([
        ...Array.from({ length: 5 }, () => call("2001-01-01T00:00:00Z")),
        call("2001-06-01T00:00:00Z"),
      ]);

    const removed = await mcpRequestAuditLogsRepository.deleteOlderThan(
      new Date("2001-03-01T00:00:00Z"),
      2,
    );

    expect(removed).toBe(5);
    const left = await db
      .select()
      .from(table)
      .where(eq(table.endpoint_name, endpoint));
    expect(left.map((row) => row.created_at.toISOString())).toEqual([
      "2001-06-01T00:00:00.000Z",
    ]);
  });

  it("filters by date, server and tool", async () => {
    const [server] = await db
      .insert(mcpServersTable)
      .values({ name: `audit${Date.now()}`, type: "STDIO", command: "true" })
      .returning();
    const made = (day: string, tool_name: string, uuid?: string) => ({
      ...call(`2002-01-${day}T12:00:00Z`),
      tool_name,
      mcp_server_uuid: uuid,
    });
    await db
      .insert(table)
      .values([
        made("01", "read", server.uuid),
        made("02", "read", server.uuid),
        made("02", "write", server.uuid),
        made("03", "other"),
      ]);
    const list = (filters: object) =>
      mcpRequestAuditLogsRepository.list({
        userId: "nobody",
        includeAll: true,
        endpointName: endpoint,
        from: new Date("2002-01-01T00:00:00Z"),
        ...filters,
      });

    const day = await list({
      from: new Date("2002-01-02T00:00:00Z"),
      to: new Date("2002-01-03T00:00:00Z"),
    });
    expect(day.logs.map((log) => log.tool_name).sort()).toEqual([
      "read",
      "write",
    ]);

    const reads = await list({
      mcpServerUuid: server.uuid,
      toolName: "read",
    });
    expect(reads.totalCount).toBe(2);
    // What can be chosen instead, not only what is chosen
    expect(reads.filters.tools).toEqual([
      { name: "read", count: 2 },
      { name: "write", count: 1 },
    ]);
    expect(reads.filters.servers).toEqual(
      expect.arrayContaining([
        { uuid: server.uuid, name: server.name, count: 3 },
      ]),
    );

    await db
      .delete(mcpServersTable)
      .where(eq(mcpServersTable.uuid, server.uuid));
  });
});
