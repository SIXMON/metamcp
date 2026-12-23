/**
 * Integration tests (real Postgres) for the edition of a namespace.
 * Run with: INTEGRATION_DATABASE_URL=... pnpm --filter backend test:integration
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)(
  "namespaces repository (integration)",
  async () => {
    const { db, pool } = await import("../index");
    const schema = await import("../schema");
    const { namespacesRepository } = await import("./namespaces.repo");
    const { toolsRepository } = await import("./tools.repo");

    const addServer = async (name: string, tools: string[]) => {
      const [server] = await db
        .insert(schema.mcpServersTable)
        .values({ name, type: "STDIO", command: "true" })
        .returning();
      await toolsRepository.syncTools({
        mcpServerUuid: server.uuid,
        tools: tools.map((tool) => ({
          name: tool,
          inputSchema: { properties: {} },
        })),
      });
      return server.uuid;
    };
    const mappings = async (namespaceUuid: string) => {
      const servers = await db
        .select()
        .from(schema.namespaceServerMappingsTable)
        .where(
          eq(schema.namespaceServerMappingsTable.namespace_uuid, namespaceUuid),
        );
      const tools = await db
        .select({
          name: schema.toolsTable.name,
          status: schema.namespaceToolMappingsTable.status,
          override: schema.namespaceToolMappingsTable.override_name,
        })
        .from(schema.namespaceToolMappingsTable)
        .innerJoin(
          schema.toolsTable,
          eq(
            schema.toolsTable.uuid,
            schema.namespaceToolMappingsTable.tool_uuid,
          ),
        )
        .where(
          eq(schema.namespaceToolMappingsTable.namespace_uuid, namespaceUuid),
        );
      return {
        servers: Object.fromEntries(
          servers.map((mapping) => [mapping.mcp_server_uuid, mapping.status]),
        ),
        tools: tools.sort((a, b) => a.name.localeCompare(b.name)),
      };
    };

    beforeEach(async () => {
      await db.execute(
        sql`TRUNCATE mcp_servers, namespaces, tools RESTART IDENTITY CASCADE`,
      );
    });
    afterAll(async () => {
      await pool.end();
    });

    it("keeps what was set on the servers that stay", async () => {
      const [kept, removed, added] = [
        await addServer("kept", ["disabled", "renamed"]),
        await addServer("removed", ["gone"]),
        await addServer("added", ["new"]),
      ];
      const namespace = await namespacesRepository.create({
        name: "ns",
        description: null,
        user_id: null,
        mcpServerUuids: [kept, removed],
      });
      await db
        .update(schema.namespaceServerMappingsTable)
        .set({ status: "INACTIVE" })
        .where(eq(schema.namespaceServerMappingsTable.mcp_server_uuid, kept));
      for (const [tool, change] of [
        ["disabled", { status: "INACTIVE" as const }],
        ["renamed", { override_name: "better_name" }],
      ] as const) {
        const [{ uuid }] = await db
          .select()
          .from(schema.toolsTable)
          .where(eq(schema.toolsTable.name, tool));
        await db
          .update(schema.namespaceToolMappingsTable)
          .set(change)
          .where(eq(schema.namespaceToolMappingsTable.tool_uuid, uuid));
      }

      await namespacesRepository.update({
        uuid: namespace.uuid,
        name: "renamed-ns",
        description: null,
        user_id: null,
        mcpServerUuids: [kept, added],
      });

      expect(await mappings(namespace.uuid)).toEqual({
        servers: { [kept]: "INACTIVE", [added]: "ACTIVE" },
        tools: [
          { name: "disabled", status: "INACTIVE", override: null },
          { name: "new", status: "ACTIVE", override: null },
          { name: "renamed", status: "ACTIVE", override: "better_name" },
        ],
      });

      await namespacesRepository.update({
        uuid: namespace.uuid,
        name: "renamed-ns",
        description: null,
        user_id: null,
        mcpServerUuids: [],
      });
      expect(await mappings(namespace.uuid)).toEqual({
        servers: {},
        tools: [],
      });
    });
  },
);
