import { inArray } from "drizzle-orm";

import { db } from "../index";
import { mcpServerHealthTable } from "../schema";

export type McpServerHealthRow = typeof mcpServerHealthTable.$inferSelect;
type Change = Partial<Omit<McpServerHealthRow, "mcp_server_uuid">>;

export const mcpServerHealthRepository = {
  async findByServerUuids(
    serverUuids: string[],
  ): Promise<Map<string, McpServerHealthRow>> {
    if (serverUuids.length === 0) return new Map();
    const rows = await db
      .select()
      .from(mcpServerHealthTable)
      .where(inArray(mcpServerHealthTable.mcp_server_uuid, serverUuids));
    return new Map(rows.map((row) => [row.mcp_server_uuid, row]));
  },

  async save(serverUuid: string, change: Change): Promise<void> {
    await db
      .insert(mcpServerHealthTable)
      .values({ mcp_server_uuid: serverUuid, ...change })
      .onConflictDoUpdate({
        target: mcpServerHealthTable.mcp_server_uuid,
        set: change,
      });
  },

  async delete(serverUuid: string): Promise<void> {
    await db
      .delete(mcpServerHealthTable)
      .where(inArray(mcpServerHealthTable.mcp_server_uuid, [serverUuid]));
  },
};
