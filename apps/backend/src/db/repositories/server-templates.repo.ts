import type { DatabaseMcpServer, TemplateConfig } from "@repo/zod-types";
import { asc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import { db } from "../index";
import { mcpServersTable, mcpServerTemplatesTable } from "../schema";

export type ServerTemplateRow = typeof mcpServerTemplatesTable.$inferSelect;
export type ServerTemplateInsert = Omit<
  typeof mcpServerTemplatesTable.$inferInsert,
  "uuid" | "created_at" | "updated_at"
>;

export class ServerTemplatesRepository {
  /** The user's own and those of the organisation. */
  async findVisible(userId: string): Promise<ServerTemplateRow[]> {
    return db
      .select()
      .from(mcpServerTemplatesTable)
      .where(
        or(
          isNull(mcpServerTemplatesTable.user_id),
          eq(mcpServerTemplatesTable.user_id, userId),
        ),
      )
      .orderBy(asc(sql`lower(${mcpServerTemplatesTable.name})`));
  }

  async findByUuids(
    uuids: (string | null)[],
  ): Promise<Map<string, ServerTemplateRow>> {
    const wanted = [...new Set(uuids.filter((uuid) => uuid !== null))];
    if (wanted.length === 0) return new Map();
    const rows = await db
      .select()
      .from(mcpServerTemplatesTable)
      .where(inArray(mcpServerTemplatesTable.uuid, wanted));
    return new Map(rows.map((row) => [row.uuid, row]));
  }

  async findByUuid(uuid: string): Promise<ServerTemplateRow | undefined> {
    return (await this.findByUuids([uuid])).get(uuid);
  }

  async create(template: ServerTemplateInsert): Promise<ServerTemplateRow> {
    const [created] = await db
      .insert(mcpServerTemplatesTable)
      .values(template)
      .returning();
    return created;
  }

  async update(
    uuid: string,
    changes: Partial<Omit<ServerTemplateInsert, "user_id">>,
  ): Promise<ServerTemplateRow | undefined> {
    const [updated] = await db
      .update(mcpServerTemplatesTable)
      .set({ ...changes, updated_at: new Date() })
      .where(eq(mcpServerTemplatesTable.uuid, uuid))
      .returning();
    return updated;
  }

  /**
   * Replaces the arguments of a template, unless what it runs changed since
   * `expected` was read (undefined then).
   */
  async replaceArgs(
    expected: Pick<ServerTemplateRow, "uuid" | "command" | "args">,
    args: string[],
  ): Promise<ServerTemplateRow | undefined> {
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(mcpServerTemplatesTable)
        .where(eq(mcpServerTemplatesTable.uuid, expected.uuid))
        .for("update");
      if (
        !current ||
        current.command !== expected.command ||
        JSON.stringify(current.args) !== JSON.stringify(expected.args)
      ) {
        return undefined;
      }
      const [updated] = await tx
        .update(mcpServerTemplatesTable)
        .set({ args, updated_at: new Date() })
        .where(eq(mcpServerTemplatesTable.uuid, expected.uuid))
        .returning();
      return updated;
    });
  }

  /** The servers that follow it keep the configuration they have. */
  async delete(uuid: string): Promise<void> {
    await db.transaction(async (tx) => {
      await tx
        .update(mcpServersTable)
        .set({ template_uuid: null, template_values: {} })
        .where(eq(mcpServersTable.template_uuid, uuid));
      await tx
        .delete(mcpServerTemplatesTable)
        .where(eq(mcpServerTemplatesTable.uuid, uuid));
    });
  }

  async findServers(templateUuids: string[]): Promise<DatabaseMcpServer[]> {
    if (templateUuids.length === 0) return [];
    return db
      .select()
      .from(mcpServersTable)
      .where(inArray(mcpServersTable.template_uuid, templateUuids))
      .orderBy(asc(mcpServersTable.name));
  }

  async countServers(templateUuids: string[]): Promise<Map<string, number>> {
    if (templateUuids.length === 0) return new Map();
    const rows = await db
      .select({
        uuid: mcpServersTable.template_uuid,
        count: sql<number>`count(*)::int`,
      })
      .from(mcpServersTable)
      .where(inArray(mcpServersTable.template_uuid, templateUuids))
      .groupBy(mcpServersTable.template_uuid);
    return new Map(rows.map(({ uuid, count }) => [uuid as string, count]));
  }

  /** Writes what a template makes of the values of a server. */
  async setConfiguration(
    serverUuid: string,
    configuration: TemplateConfig & {
      template_uuid: string;
      template_values: Record<string, string>;
    },
  ): Promise<DatabaseMcpServer | undefined> {
    const [updated] = await db
      .update(mcpServersTable)
      .set(configuration)
      .where(eq(mcpServersTable.uuid, serverUuid))
      .returning();
    return updated;
  }
}

export const serverTemplatesRepository = new ServerTemplatesRepository();
