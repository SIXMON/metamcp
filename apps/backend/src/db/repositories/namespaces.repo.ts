import {
  DatabaseNamespace,
  DatabaseNamespaceTool,
  DatabaseNamespaceWithServers,
  NamespaceCreateInput,
  NamespaceUpdateInput,
} from "@repo/zod-types";
import { and, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";

import { db } from "../index";
import {
  mcpServersTable,
  namespaceServerMappingsTable,
  namespacesTable,
  namespaceToolMappingsTable,
  toolsTable,
} from "../schema";
import { type AccessibleFilter, accessibleWhere } from "./access-filter";

export class NamespacesRepository {
  async create(input: NamespaceCreateInput): Promise<DatabaseNamespace> {
    return await db.transaction(async (tx) => {
      // Create the namespace
      const [createdNamespace] = await tx
        .insert(namespacesTable)
        .values({
          name: input.name,
          description: input.description,
          user_id: input.user_id,
          new_tools: input.new_tools,
          read_only: input.read_only,
        })
        .returning();

      if (!createdNamespace) {
        throw new Error("Failed to create namespace");
      }

      // If mcp server UUIDs are provided, create the mappings with default ACTIVE status
      if (input.mcpServerUuids && input.mcpServerUuids.length > 0) {
        const mappings = input.mcpServerUuids.map((serverUuid) => ({
          namespace_uuid: createdNamespace.uuid,
          mcp_server_uuid: serverUuid,
          status: "ACTIVE" as const,
        }));

        await tx.insert(namespaceServerMappingsTable).values(mappings);

        // Also create namespace-tool mappings for all tools of the selected servers
        const serverTools = await tx
          .select({
            uuid: toolsTable.uuid,
            mcp_server_uuid: toolsTable.mcp_server_uuid,
          })
          .from(toolsTable)
          .where(
            and(
              inArray(toolsTable.mcp_server_uuid, input.mcpServerUuids),
              isNull(toolsTable.missing_since),
            ),
          );

        if (serverTools.length > 0) {
          const toolMappings = serverTools.map((tool) => ({
            namespace_uuid: createdNamespace.uuid,
            tool_uuid: tool.uuid,
            mcp_server_uuid: tool.mcp_server_uuid,
            status: "ACTIVE" as const,
          }));

          await tx.insert(namespaceToolMappingsTable).values(toolMappings);
        }
      }

      return createdNamespace;
    });
  }

  async findAll(): Promise<DatabaseNamespace[]> {
    return await db
      .select()
      .from(namespacesTable)
      .orderBy(desc(namespacesTable.created_at));
  }

  // Find namespaces a principal can see (owned, shared, organisation for admins)
  async findAllByAccess(
    filter: AccessibleFilter,
  ): Promise<DatabaseNamespace[]> {
    return await db
      .select()
      .from(namespacesTable)
      .where(
        accessibleWhere(filter, namespacesTable.user_id, namespacesTable.uuid),
      )
      .orderBy(desc(namespacesTable.created_at));
  }

  // Find namespaces owned by a specific user
  async findByUserId(userId: string): Promise<DatabaseNamespace[]> {
    return await db
      .select()
      .from(namespacesTable)
      .where(eq(namespacesTable.user_id, userId))
      .orderBy(desc(namespacesTable.created_at));
  }

  async findByUuid(uuid: string): Promise<DatabaseNamespace | undefined> {
    const [namespace] = await db
      .select()
      .from(namespacesTable)
      .where(eq(namespacesTable.uuid, uuid));

    return namespace;
  }

  // Find namespace by name within user scope (for uniqueness checks)
  async findByNameAndUserId(
    name: string,
    userId: string | null,
  ): Promise<DatabaseNamespace | undefined> {
    const [namespace] = await db
      .select()
      .from(namespacesTable)
      .where(
        and(
          eq(namespacesTable.name, name),
          userId
            ? eq(namespacesTable.user_id, userId)
            : isNull(namespacesTable.user_id),
        ),
      )
      .limit(1);

    return namespace;
  }

  async findByUuidWithServers(
    uuid: string,
  ): Promise<DatabaseNamespaceWithServers | null> {
    // First, get the namespace
    const namespace = await this.findByUuid(uuid);

    if (!namespace) {
      return null;
    }

    // Then, get servers associated with this namespace
    const serversData = await db
      .select({
        uuid: mcpServersTable.uuid,
        name: mcpServersTable.name,
        description: mcpServersTable.description,
        type: mcpServersTable.type,
        command: mcpServersTable.command,
        args: mcpServersTable.args,
        url: mcpServersTable.url,
        env: mcpServersTable.env,
        bearerToken: mcpServersTable.bearerToken,
        headers: mcpServersTable.headers,
        forward_headers: mcpServersTable.forward_headers,
        error_status: mcpServersTable.error_status,
        created_at: mcpServersTable.created_at,
        user_id: mcpServersTable.user_id,
        status: namespaceServerMappingsTable.status,
      })
      .from(mcpServersTable)
      .innerJoin(
        namespaceServerMappingsTable,
        eq(mcpServersTable.uuid, namespaceServerMappingsTable.mcp_server_uuid),
      )
      .where(eq(namespaceServerMappingsTable.namespace_uuid, uuid));

    // Format the servers without date conversion
    const servers = serversData.map((server) => ({
      uuid: server.uuid,
      name: server.name,
      description: server.description,
      type: server.type,
      command: server.command,
      args: server.args || [],
      url: server.url,
      env: server.env || {},
      bearerToken: server.bearerToken,
      headers: server.headers || {},
      forward_headers: server.forward_headers || {},
      error_status: server.error_status,
      created_at: server.created_at,
      user_id: server.user_id,
      status: server.status,
    }));

    return {
      ...namespace,
      servers,
    };
  }

  async findToolsByNamespaceUuid(
    namespaceUuid: string,
  ): Promise<DatabaseNamespaceTool[]> {
    const toolsData = await db
      .select({
        // Tool fields
        uuid: toolsTable.uuid,
        name: toolsTable.name,
        description: toolsTable.description,
        toolSchema: toolsTable.toolSchema,
        created_at: toolsTable.created_at,
        updated_at: toolsTable.updated_at,
        mcp_server_uuid: toolsTable.mcp_server_uuid,
        annotations: toolsTable.annotations,
        // Server fields
        serverName: mcpServersTable.name,
        serverUuid: mcpServersTable.uuid,
        // Namespace mapping fields
        status: namespaceToolMappingsTable.status,
        pendingSince: namespaceToolMappingsTable.pending_since,
        acceptedDefinition: namespaceToolMappingsTable.accepted_definition,
        overrideName: namespaceToolMappingsTable.override_name,
        overrideTitle: namespaceToolMappingsTable.override_title,
        overrideDescription: namespaceToolMappingsTable.override_description,
        overrideAnnotations: namespaceToolMappingsTable.override_annotations,
      })
      .from(toolsTable)
      .innerJoin(
        namespaceToolMappingsTable,
        eq(toolsTable.uuid, namespaceToolMappingsTable.tool_uuid),
      )
      .innerJoin(
        mcpServersTable,
        eq(toolsTable.mcp_server_uuid, mcpServersTable.uuid),
      )
      .where(
        and(
          eq(namespaceToolMappingsTable.namespace_uuid, namespaceUuid),
          isNull(toolsTable.missing_since),
        ),
      )
      .orderBy(desc(toolsTable.created_at));

    return toolsData;
  }

  async deleteByUuid(uuid: string): Promise<DatabaseNamespace | undefined> {
    const [deletedNamespace] = await db
      .delete(namespacesTable)
      .where(eq(namespacesTable.uuid, uuid))
      .returning();

    return deletedNamespace;
  }

  async update(input: NamespaceUpdateInput): Promise<DatabaseNamespace> {
    return await db.transaction(async (tx) => {
      const [previous] = await tx
        .select({ new_tools: namespacesTable.new_tools })
        .from(namespacesTable)
        .where(eq(namespacesTable.uuid, input.uuid))
        .for("update");
      // Update the namespace
      const [updatedNamespace] = await tx
        .update(namespacesTable)
        .set({
          name: input.name,
          description: input.description,
          user_id: input.user_id,
          new_tools: input.new_tools,
          read_only: input.read_only,
          updated_at: new Date(),
        })
        .where(eq(namespacesTable.uuid, input.uuid))
        .returning();

      if (!updatedNamespace) {
        throw new Error("Namespace not found");
      }

      // If mcpServerUuids are provided, update the mappings
      if (input.mcpServerUuids) {
        const serverUuids = input.mcpServerUuids;
        const inNamespace = eq(
          namespaceServerMappingsTable.namespace_uuid,
          input.uuid,
        );

        // Servers that stay keep their mappings: the disabled servers and
        // tools, and the tool overrides, were set in this namespace by hand.
        await tx
          .delete(namespaceServerMappingsTable)
          .where(
            serverUuids.length > 0
              ? and(
                  inNamespace,
                  notInArray(
                    namespaceServerMappingsTable.mcp_server_uuid,
                    serverUuids,
                  ),
                )
              : inNamespace,
          );
        const toolsInNamespace = eq(
          namespaceToolMappingsTable.namespace_uuid,
          input.uuid,
        );
        await tx
          .delete(namespaceToolMappingsTable)
          .where(
            serverUuids.length > 0
              ? and(
                  toolsInNamespace,
                  notInArray(
                    namespaceToolMappingsTable.mcp_server_uuid,
                    serverUuids,
                  ),
                )
              : toolsInNamespace,
          );

        // Then map what is missing: added servers, and their known tools
        if (serverUuids.length > 0) {
          await tx
            .insert(namespaceServerMappingsTable)
            .values(
              serverUuids.map((serverUuid) => ({
                namespace_uuid: input.uuid,
                mcp_server_uuid: serverUuid,
                status: "ACTIVE" as const,
              })),
            )
            .onConflictDoNothing();

          const serverTools = await tx
            .select({
              uuid: toolsTable.uuid,
              mcp_server_uuid: toolsTable.mcp_server_uuid,
            })
            .from(toolsTable)
            .where(
              and(
                inArray(toolsTable.mcp_server_uuid, serverUuids),
                isNull(toolsTable.missing_since),
              ),
            );

          if (serverTools.length > 0) {
            await tx
              .insert(namespaceToolMappingsTable)
              .values(
                serverTools.map((tool) => ({
                  namespace_uuid: input.uuid,
                  tool_uuid: tool.uuid,
                  mcp_server_uuid: tool.mcp_server_uuid,
                  status: "ACTIVE" as const,
                })),
              )
              .onConflictDoNothing();
          }
        }
      }

      // Reviews start with what the namespace exposes now
      if (
        previous?.new_tools === "allow" &&
        updatedNamespace.new_tools === "review"
      ) {
        await tx.execute(sql`
          insert into namespace_tool_mappings
            (namespace_uuid, tool_uuid, mcp_server_uuid)
          select s.namespace_uuid, t.uuid, t.mcp_server_uuid
          from namespace_server_mappings s
          join tools t on t.mcp_server_uuid = s.mcp_server_uuid
          where s.namespace_uuid = ${input.uuid} and t.missing_since is null
          on conflict (namespace_uuid, tool_uuid) do nothing
        `);
      }

      return updatedNamespace;
    });
  }
}

export const namespacesRepository = new NamespacesRepository();
