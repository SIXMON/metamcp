import {
  and,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  notInArray,
  or,
} from "drizzle-orm";

import { capDiff } from "../../lib/mcp-updates/tool-diff";
import { db } from "../index";
import {
  mcpServerSnapshotsTable,
  mcpServerUpdatesTable,
  mcpServerVersionEventsTable,
} from "../schema";

export type McpServerUpdateRow = typeof mcpServerUpdatesTable.$inferSelect;
export type McpServerUpdateFacts = Partial<
  Omit<typeof mcpServerUpdatesTable.$inferInsert, "mcp_server_uuid">
>;
export type VersionEventRow = typeof mcpServerVersionEventsTable.$inferSelect;
export type VersionEventInsert = Omit<
  typeof mcpServerVersionEventsTable.$inferInsert,
  "uuid" | "created_at"
>;

const EVENTS_KEPT = 50;
export class McpServerUpdatesRepository {
  async findByServerUuids(
    serverUuids: string[],
  ): Promise<Map<string, McpServerUpdateRow>> {
    if (serverUuids.length === 0) return new Map();
    const rows = await db
      .select()
      .from(mcpServerUpdatesTable)
      .where(inArray(mcpServerUpdatesTable.mcp_server_uuid, serverUuids));
    return new Map(rows.map((row) => [row.mcp_server_uuid, row]));
  }

  async findByServerUuid(
    serverUuid: string,
  ): Promise<McpServerUpdateRow | undefined> {
    return (await this.findByServerUuids([serverUuid])).get(serverUuid);
  }

  /** The versions servers reported when their tools were last listed. */
  async findReportedVersions(
    serverUuids: string[],
  ): Promise<Map<string, string>> {
    if (serverUuids.length === 0) return new Map();
    const rows = await db
      .select({
        uuid: mcpServerSnapshotsTable.mcp_server_uuid,
        info: mcpServerSnapshotsTable.server_info,
      })
      .from(mcpServerSnapshotsTable)
      .where(inArray(mcpServerSnapshotsTable.mcp_server_uuid, serverUuids));
    return new Map(
      rows.flatMap(({ uuid, info }) =>
        info?.version ? [[uuid, info.version] as const] : [],
      ),
    );
  }

  async save(serverUuid: string, facts: McpServerUpdateFacts): Promise<void> {
    await db
      .insert(mcpServerUpdatesTable)
      .values({ mcp_server_uuid: serverUuid, ...facts })
      .onConflictDoUpdate({
        target: mcpServerUpdatesTable.mcp_server_uuid,
        set: facts,
      });
  }

  /**
   * Takes the check of a server that was not attempted since `before`: only
   * one of the MetaMCP instances sharing the database gets it.
   */
  async claimCheck(serverUuid: string, before: Date): Promise<boolean> {
    const claimed = await db
      .insert(mcpServerUpdatesTable)
      .values({ mcp_server_uuid: serverUuid, attempted_at: new Date() })
      .onConflictDoUpdate({
        target: mcpServerUpdatesTable.mcp_server_uuid,
        set: { attempted_at: new Date() },
        setWhere: or(
          isNull(mcpServerUpdatesTable.attempted_at),
          lt(mcpServerUpdatesTable.attempted_at, before),
        ),
      })
      .returning({ uuid: mcpServerUpdatesTable.mcp_server_uuid });
    return claimed.length > 0;
  }

  async addEvent(event: VersionEventInsert): Promise<void> {
    await db.insert(mcpServerVersionEventsTable).values({
      ...event,
      tool_diff: event.tool_diff ? capDiff(event.tool_diff) : null,
    });
    // The history of a server stays short
    const kept = db
      .select({ uuid: mcpServerVersionEventsTable.uuid })
      .from(mcpServerVersionEventsTable)
      .where(
        eq(mcpServerVersionEventsTable.mcp_server_uuid, event.mcp_server_uuid),
      )
      .orderBy(desc(mcpServerVersionEventsTable.created_at))
      .limit(EVENTS_KEPT);
    await db
      .delete(mcpServerVersionEventsTable)
      .where(
        and(
          eq(
            mcpServerVersionEventsTable.mcp_server_uuid,
            event.mcp_server_uuid,
          ),
          notInArray(mcpServerVersionEventsTable.uuid, kept),
        ),
      );
  }

  async listEvents(
    serverUuid: string,
    limit = EVENTS_KEPT,
  ): Promise<VersionEventRow[]> {
    return db
      .select()
      .from(mcpServerVersionEventsTable)
      .where(eq(mcpServerVersionEventsTable.mcp_server_uuid, serverUuid))
      .orderBy(desc(mcpServerVersionEventsTable.created_at))
      .limit(limit);
  }

  /** The last time a version was put in service, by a person or not. */
  async lastUpdate(serverUuid: string): Promise<VersionEventRow | undefined> {
    const [event] = await db
      .select()
      .from(mcpServerVersionEventsTable)
      .where(
        and(
          eq(mcpServerVersionEventsTable.mcp_server_uuid, serverUuid),
          eq(mcpServerVersionEventsTable.kind, "updated"),
        ),
      )
      .orderBy(desc(mcpServerVersionEventsTable.created_at))
      .limit(1);
    return event;
  }
}

export const mcpServerUpdatesRepository = new McpServerUpdatesRepository();
