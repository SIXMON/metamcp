import {
  and,
  count,
  countDistinct,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  sql,
} from "drizzle-orm";

import { db } from "../index";
import {
  alertSettingsTable,
  mcpRequestAuditLogsTable,
  namespaceServerMappingsTable,
  namespacesTable,
  namespaceToolMappingsTable,
  sentAlertsTable,
  toolsTable,
  usersTable,
} from "../schema";
import { type AccessibleFilter, accessibleWhere } from "./access-filter";

export type AlertSettingsRow = typeof alertSettingsTable.$inferSelect;

/** A problem that comes back sooner is not told again. */
const REPEAT_AFTER = sql`interval '1 day'`;
/** Then forgotten: the day it comes back, it is a new one. */
const FORGET_AFTER = sql`interval '30 days'`;

export const attentionRepository = {
  /** The tools namespaces hold until someone accepts them. */
  async pendingTools(
    namespaceUuids: string[],
  ): Promise<Map<string, { count: number; since: Date }>> {
    if (namespaceUuids.length === 0) return new Map();
    const mapping = namespaceToolMappingsTable;
    const rows = await db
      .select({
        namespace: mapping.namespace_uuid,
        count: count(),
        since: max(mapping.pending_since),
      })
      .from(mapping)
      .innerJoin(toolsTable, eq(toolsTable.uuid, mapping.tool_uuid))
      .innerJoin(
        namespaceServerMappingsTable,
        and(
          eq(
            namespaceServerMappingsTable.namespace_uuid,
            mapping.namespace_uuid,
          ),
          eq(
            namespaceServerMappingsTable.mcp_server_uuid,
            mapping.mcp_server_uuid,
          ),
          eq(namespaceServerMappingsTable.status, "ACTIVE"),
        ),
      )
      .where(
        and(
          inArray(mapping.namespace_uuid, namespaceUuids),
          eq(mapping.status, "ACTIVE"),
          isNotNull(mapping.pending_since),
          isNull(toolsTable.missing_since),
        ),
      )
      .groupBy(mapping.namespace_uuid);
    return new Map(
      rows.flatMap((row) =>
        row.since
          ? [[row.namespace, { count: row.count, since: row.since }] as const]
          : [],
      ),
    );
  },

  /** Namespaces with servers in them, and whether a client ever called one. */
  async namespaceUse(
    filter: AccessibleFilter,
  ): Promise<{ filled: number; called: boolean }> {
    const accessible = accessibleWhere(
      filter,
      namespacesTable.user_id,
      namespacesTable.uuid,
    );
    const calls = db
      .select({ uuid: mcpRequestAuditLogsTable.uuid })
      .from(mcpRequestAuditLogsTable)
      .where(eq(mcpRequestAuditLogsTable.namespace_uuid, namespacesTable.uuid));
    const [[filled], called] = await Promise.all([
      db
        .select({ count: countDistinct(namespacesTable.uuid) })
        .from(namespacesTable)
        .innerJoin(
          namespaceServerMappingsTable,
          eq(namespaceServerMappingsTable.namespace_uuid, namespacesTable.uuid),
        )
        .where(accessible),
      db
        .select({ uuid: namespacesTable.uuid })
        .from(namespacesTable)
        .where(and(accessible, exists(calls)))
        .limit(1),
    ]);
    return { filled: filled?.count ?? 0, called: called.length > 0 };
  },

  async getSettings(userId: string): Promise<AlertSettingsRow | undefined> {
    const [row] = await db
      .select()
      .from(alertSettingsTable)
      .where(eq(alertSettingsTable.user_id, userId));
    return row;
  },

  async saveSettings(settings: AlertSettingsRow): Promise<void> {
    await db.insert(alertSettingsTable).values(settings).onConflictDoUpdate({
      target: alertSettingsTable.user_id,
      set: settings,
    });
  },

  /** The accounts that can be told anything, with how they want it. */
  async recipients(): Promise<
    { id: string; email: string; settings: AlertSettingsRow | null }[]
  > {
    return await db
      .select({
        id: usersTable.id,
        email: usersTable.email,
        settings: alertSettingsTable,
      })
      .from(usersTable)
      .leftJoin(
        alertSettingsTable,
        eq(alertSettingsTable.user_id, usersTable.id),
      )
      .where(eq(usersTable.disabled, false));
  },

  /** The problems a user was told about and that were not solved since. */
  async unresolvedAlerts(userId: string): Promise<Set<string>> {
    const rows = await db
      .select({ key: sentAlertsTable.key })
      .from(sentAlertsTable)
      .where(
        and(
          eq(sentAlertsTable.user_id, userId),
          isNull(sentAlertsTable.resolved_at),
        ),
      );
    return new Set(rows.map(({ key }) => key));
  },

  async resolveAlerts(userId: string, keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await db
      .update(sentAlertsTable)
      .set({ resolved_at: sql`now()` })
      .where(
        and(
          eq(sentAlertsTable.user_id, userId),
          inArray(sentAlertsTable.key, keys),
        ),
      );
  },

  /**
   * Of these problems, the ones to tell the user about now. Each is claimed
   * once, whatever the number of MetaMCP instances.
   */
  async claimAlerts(userId: string, keys: string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set();
    const rows = await db
      .insert(sentAlertsTable)
      .values(keys.map((key) => ({ user_id: userId, key })))
      .onConflictDoUpdate({
        target: [sentAlertsTable.user_id, sentAlertsTable.key],
        set: { sent_at: sql`now()`, resolved_at: null },
        setWhere: and(
          isNotNull(sentAlertsTable.resolved_at),
          lt(sentAlertsTable.sent_at, sql`now() - ${REPEAT_AFTER}`),
        ),
      })
      .returning({ key: sentAlertsTable.key });
    return new Set(rows.map(({ key }) => key));
  },

  /** Nobody could be told: try again later. */
  async releaseAlerts(userId: string, keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await db
      .delete(sentAlertsTable)
      .where(
        and(
          eq(sentAlertsTable.user_id, userId),
          inArray(sentAlertsTable.key, keys),
        ),
      );
  },

  async forgetOldAlerts(): Promise<void> {
    await db
      .delete(sentAlertsTable)
      .where(
        and(
          isNotNull(sentAlertsTable.resolved_at),
          lt(sentAlertsTable.resolved_at, sql`now() - ${FORGET_AFTER}`),
        ),
      );
  },
};
