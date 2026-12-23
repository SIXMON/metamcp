/**
 * Audit logs of MCP requests against a real, migrated Postgres database.
 * Run with: INTEGRATION_DATABASE_URL=... pnpm --filter backend test:integration
 */
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)("Audit logs (integration)", async () => {
  const { db, pool } = await import("../index");
  const { mcpRequestAuditLogsTable: table } = await import("../schema");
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
});
