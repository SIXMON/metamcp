import {
  DatabaseTool,
  ToolCreateInput,
  ToolUpsertInput,
} from "@repo/zod-types";
import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";

import { stableStringify } from "../../lib/stable-json";
import { db } from "../index";
import {
  mcpServersTable,
  namespacesTable,
  namespaceToolMappingsTable,
  toolsTable,
} from "../schema";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type ToolRow = typeof toolsTable.$inferSelect;

export interface ToolSyncResult {
  upserted: DatabaseTool[];
  /** Listed before, not anymore */
  missing: DatabaseTool[];
  /** Namespaces where a tool appeared or waits for a review since */
  namespaceUuids: string[];
}

const insertedValues = (input: ToolUpsertInput) =>
  input.tools.map((tool) => ({
    name: tool.name,
    description: tool.description || "",
    toolSchema: {
      type: "object" as const,
      ...tool.inputSchema,
    },
    annotations: tool.annotations ?? null,
    mcp_server_uuid: input.mcpServerUuid,
  }));

/** Whether what someone read before accepting the tool is no longer true. */
const definitionChanged = (
  before: ToolRow,
  after: ReturnType<typeof insertedValues>[number],
): boolean =>
  (before.description ?? "") !== after.description ||
  stableStringify(before.toolSchema) !== stableStringify(after.toolSchema) ||
  // Unknown for the tools stored before MetaMCP kept the annotations
  (before.annotations !== null &&
    stableStringify(before.annotations) !== stableStringify(after.annotations));

export class ToolsRepository {
  /** The tools a server lists. */
  async findByMcpServerUuid(mcpServerUuid: string): Promise<DatabaseTool[]> {
    return await db
      .select()
      .from(toolsTable)
      .where(
        and(
          eq(toolsTable.mcp_server_uuid, mcpServerUuid),
          isNull(toolsTable.missing_since),
        ),
      )
      .orderBy(toolsTable.name);
  }

  async create(input: ToolCreateInput): Promise<DatabaseTool> {
    const [createdTool] = await db.insert(toolsTable).values(input).returning();

    return createdTool;
  }

  /**
   * Stores tools a server lists, and settles what its namespaces do with the
   * new and changed ones. The tools left out are not touched.
   */
  async bulkUpsert(input: ToolUpsertInput): Promise<DatabaseTool[]> {
    return (await db.transaction((tx) => this.upsert(tx, input))).upserted;
  }

  private async upsert(
    tx: Transaction,
    input: ToolUpsertInput,
  ): Promise<Omit<ToolSyncResult, "missing">> {
    if (input.tools.length === 0) {
      return { upserted: [], namespaceUuids: [] };
    }
    // One at a time per server: changes are found by comparison
    await tx
      .select({ uuid: mcpServersTable.uuid })
      .from(mcpServersTable)
      .where(eq(mcpServersTable.uuid, input.mcpServerUuid))
      .for("no key update");

    // A server that lists a name twice serves the first one
    const values = [
      ...new Map(
        insertedValues(input)
          .reverse()
          .map((tool) => [tool.name, tool]),
      ).values(),
    ].reverse();
    const known = new Map(
      (
        await tx
          .select()
          .from(toolsTable)
          .where(eq(toolsTable.mcp_server_uuid, input.mcpServerUuid))
      ).map((tool) => [tool.name, tool]),
    );
    const changed = values.flatMap((tool) => {
      const before = known.get(tool.name);
      return before && definitionChanged(before, tool) ? [before] : [];
    });

    const upserted = await tx
      .insert(toolsTable)
      .values(values)
      .onConflictDoUpdate({
        target: [toolsTable.mcp_server_uuid, toolsTable.name],
        set: {
          description: sql`excluded.description`,
          toolSchema: sql`excluded.tool_schema`,
          annotations: sql`excluded.annotations`,
          missing_since: null,
          updated_at: new Date(),
        },
      })
      .returning();

    const reviewed = await this.holdForReview(tx, changed);
    const mapped = await this.mapNewTools(tx, input.mcpServerUuid);
    return { upserted, namespaceUuids: [...new Set([...reviewed, ...mapped])] };
  }

  /**
   * Withdraws changed tools from the namespaces that review them. Someone
   * accepted another description: a server could otherwise have a harmless
   * tool accepted, then turn it into something else.
   */
  private async holdForReview(
    tx: Transaction,
    changed: ToolRow[],
  ): Promise<string[]> {
    const namespaceUuids: string[] = [];
    for (const tool of changed) {
      const held = await tx
        .update(namespaceToolMappingsTable)
        .set({
          status: "INACTIVE",
          pending_since: new Date(),
          accepted_definition: {
            description: tool.description,
            toolSchema: tool.toolSchema,
          },
        })
        .where(
          and(
            eq(namespaceToolMappingsTable.tool_uuid, tool.uuid),
            // Neither those someone disabled nor those already waiting
            eq(namespaceToolMappingsTable.status, "ACTIVE"),
            inArray(
              namespaceToolMappingsTable.namespace_uuid,
              tx
                .select({ uuid: namespacesTable.uuid })
                .from(namespacesTable)
                .where(eq(namespacesTable.new_tools, "review")),
            ),
          ),
        )
        .returning({ uuid: namespaceToolMappingsTable.namespace_uuid });
      namespaceUuids.push(...held.map(({ uuid }) => uuid));
    }
    return namespaceUuids;
  }

  /**
   * Gives the tools of a server their place in its namespaces: exposed, or
   * waiting for a review.
   */
  private async mapNewTools(
    tx: Transaction,
    mcpServerUuid: string,
  ): Promise<string[]> {
    const { rows } = await tx.execute<{ namespace_uuid: string }>(sql`
      insert into namespace_tool_mappings
        (namespace_uuid, tool_uuid, mcp_server_uuid, status, pending_since)
      select n.uuid, t.uuid, t.mcp_server_uuid,
        case n.new_tools when 'review' then 'INACTIVE' else 'ACTIVE' end
          ::mcp_server_status,
        case n.new_tools when 'review' then now() end
      from namespace_server_mappings s
      join namespaces n on n.uuid = s.namespace_uuid
      join tools t on t.mcp_server_uuid = s.mcp_server_uuid
      where s.mcp_server_uuid = ${mcpServerUuid} and t.missing_since is null
      on conflict (namespace_uuid, tool_uuid) do nothing
      returning namespace_uuid
    `);
    return rows.map((row) => row.namespace_uuid);
  }

  async findByUuid(uuid: string): Promise<DatabaseTool | undefined> {
    const [tool] = await db
      .select()
      .from(toolsTable)
      .where(eq(toolsTable.uuid, uuid))
      .limit(1);

    return tool;
  }

  async deleteByUuid(uuid: string): Promise<DatabaseTool | undefined> {
    const [deletedTool] = await db
      .delete(toolsTable)
      .where(eq(toolsTable.uuid, uuid))
      .returning();

    return deletedTool;
  }

  /**
   * Stores the complete list of the tools of a server. Those it no longer
   * lists are kept, marked as missing: what the namespaces decided about
   * them has to hold if they come back.
   */
  async syncTools(input: ToolUpsertInput): Promise<ToolSyncResult> {
    return await db.transaction(async (tx) => {
      const { upserted, namespaceUuids } = await this.upsert(tx, input);
      const listed = input.tools.map((tool) => tool.name);
      const missing = await tx
        .update(toolsTable)
        .set({ missing_since: new Date() })
        .where(
          and(
            eq(toolsTable.mcp_server_uuid, input.mcpServerUuid),
            isNull(toolsTable.missing_since),
            ...(listed.length > 0 ? [notInArray(toolsTable.name, listed)] : []),
          ),
        )
        .returning();
      return { upserted, missing, namespaceUuids };
    });
  }
}

export const toolsRepository = new ToolsRepository();
