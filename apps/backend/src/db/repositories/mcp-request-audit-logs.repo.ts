import { and, count, desc, eq, gte, inArray, lt, or } from "drizzle-orm";

import logger from "@/utils/logger";

import { db } from "../index";
import {
  apiKeysTable,
  mcpRequestAuditLogsTable,
  mcpServersTable,
  namespacesTable,
} from "../schema";

export interface McpRequestAuditLogCreateInput {
  endpointName: string;
  namespaceUuid: string;
  sessionId: string;
  authMethod: "api_key" | "oauth" | "none";
  apiKeyUuid?: string;
  apiKeyUserId?: string;
  oauthUserId?: string;
  mcpServerUuid?: string;
  mcpServerName?: string;
  toolName: string;
  status: "SUCCESS" | "ERROR";
  durationMs: number;
  errorMessage?: string;
}

export interface McpRequestAuditLogListInput {
  userId: string;
  /** Administrators: no per-user restriction. */
  includeAll?: boolean;
  limit?: number;
  offset?: number;
  endpointName?: string;
  apiKeyUuid?: string;
  namespaceUuid?: string;
  mcpServerUuid?: string;
  toolName?: string;
  status?: "SUCCESS" | "ERROR";
  /** Calls made from this moment on, and before the other one. */
  from?: Date;
  to?: Date;
}

/** Tools offered to filter on: a list to choose from has to end somewhere. */
const TOOL_CHOICES = 200;

/**
 * Administrators see every call; other users only the calls made with their
 * own API keys or OAuth tokens (anonymous/organisation-key calls included
 * nobody's identity and are therefore admin-only).
 */
export function visibleCalls(userId: string, includeAll: boolean) {
  if (includeAll) {
    return [];
  }
  return [
    or(
      eq(mcpRequestAuditLogsTable.api_key_user_id, userId),
      eq(mcpRequestAuditLogsTable.oauth_user_id, userId),
    ),
  ];
}

export class McpRequestAuditLogsRepository {
  async create(input: McpRequestAuditLogCreateInput): Promise<void> {
    try {
      await db.insert(mcpRequestAuditLogsTable).values({
        endpoint_name: input.endpointName,
        namespace_uuid: input.namespaceUuid,
        session_id: input.sessionId,
        auth_method: input.authMethod,
        api_key_uuid: input.apiKeyUuid,
        api_key_user_id: input.apiKeyUserId,
        oauth_user_id: input.oauthUserId,
        mcp_server_uuid: input.mcpServerUuid,
        mcp_server_name: input.mcpServerName,
        tool_name: input.toolName,
        status: input.status,
        duration_ms: input.durationMs,
        error_message: input.errorMessage,
      });
    } catch (error) {
      logger.error("Failed to persist MCP request audit log:", error);
    }
  }

  /**
   * Retention: removes entries older than `cutoff`, returns how many. In
   * batches, since a busy instance may have millions of them.
   */
  async deleteOlderThan(cutoff: Date, batchSize = 10_000): Promise<number> {
    let removed = 0;
    for (;;) {
      const batch = db
        .select({ uuid: mcpRequestAuditLogsTable.uuid })
        .from(mcpRequestAuditLogsTable)
        .where(lt(mcpRequestAuditLogsTable.created_at, cutoff))
        .orderBy(mcpRequestAuditLogsTable.created_at)
        .limit(batchSize);
      const { rowCount } = await db
        .delete(mcpRequestAuditLogsTable)
        .where(inArray(mcpRequestAuditLogsTable.uuid, batch));
      removed += rowCount ?? 0;
      if ((rowCount ?? 0) < batchSize) return removed;
    }
  }

  private getListWhereConditions(input: McpRequestAuditLogListInput) {
    const whereConditions = [
      ...visibleCalls(input.userId, input.includeAll ?? false),
    ];

    if (input.endpointName) {
      whereConditions.push(
        eq(mcpRequestAuditLogsTable.endpoint_name, input.endpointName),
      );
    }

    if (input.apiKeyUuid) {
      whereConditions.push(
        eq(mcpRequestAuditLogsTable.api_key_uuid, input.apiKeyUuid),
      );
    }

    if (input.namespaceUuid) {
      whereConditions.push(
        eq(mcpRequestAuditLogsTable.namespace_uuid, input.namespaceUuid),
      );
    }

    if (input.mcpServerUuid) {
      whereConditions.push(
        eq(mcpRequestAuditLogsTable.mcp_server_uuid, input.mcpServerUuid),
      );
    }

    if (input.toolName) {
      whereConditions.push(
        eq(mcpRequestAuditLogsTable.tool_name, input.toolName),
      );
    }

    if (input.status) {
      whereConditions.push(eq(mcpRequestAuditLogsTable.status, input.status));
    }

    if (input.from) {
      whereConditions.push(
        gte(mcpRequestAuditLogsTable.created_at, input.from),
      );
    }

    if (input.to) {
      whereConditions.push(lt(mcpRequestAuditLogsTable.created_at, input.to));
    }

    return whereConditions;
  }

  async list(input: McpRequestAuditLogListInput) {
    const limit = input.limit ?? 100;
    const offset = input.offset ?? 0;
    const whereConditions = this.getListWhereConditions(input);
    const whereClause = and(...whereConditions);

    const [rows, totalRows, apiKeys, namespaces, servers, tools, statuses] =
      await Promise.all([
        db
          .select({
            uuid: mcpRequestAuditLogsTable.uuid,
            created_at: mcpRequestAuditLogsTable.created_at,
            endpoint_name: mcpRequestAuditLogsTable.endpoint_name,
            namespace_uuid: mcpRequestAuditLogsTable.namespace_uuid,
            namespace_name: namespacesTable.name,
            session_id: mcpRequestAuditLogsTable.session_id,
            auth_method: mcpRequestAuditLogsTable.auth_method,
            api_key_uuid: mcpRequestAuditLogsTable.api_key_uuid,
            api_key_name: apiKeysTable.name,
            api_key_user_id: mcpRequestAuditLogsTable.api_key_user_id,
            oauth_user_id: mcpRequestAuditLogsTable.oauth_user_id,
            mcp_server_uuid: mcpRequestAuditLogsTable.mcp_server_uuid,
            mcp_server_name: mcpRequestAuditLogsTable.mcp_server_name,
            registered_mcp_server_name: mcpServersTable.name,
            tool_name: mcpRequestAuditLogsTable.tool_name,
            status: mcpRequestAuditLogsTable.status,
            duration_ms: mcpRequestAuditLogsTable.duration_ms,
            error_message: mcpRequestAuditLogsTable.error_message,
          })
          .from(mcpRequestAuditLogsTable)
          .leftJoin(
            apiKeysTable,
            eq(apiKeysTable.uuid, mcpRequestAuditLogsTable.api_key_uuid),
          )
          .leftJoin(
            namespacesTable,
            eq(namespacesTable.uuid, mcpRequestAuditLogsTable.namespace_uuid),
          )
          .leftJoin(
            mcpServersTable,
            eq(mcpServersTable.uuid, mcpRequestAuditLogsTable.mcp_server_uuid),
          )
          .where(whereClause)
          .orderBy(desc(mcpRequestAuditLogsTable.created_at))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: count() })
          .from(mcpRequestAuditLogsTable)
          .where(whereClause),
        this.listApiKeyFilters(input),
        this.listNamespaceFilters(input),
        this.listServerFilters(input),
        this.listToolFilters(input),
        this.listStatusFilters(input),
      ]);

    return {
      logs: rows.map((row) => ({
        ...row,
        mcp_server_name: row.mcp_server_name ?? row.registered_mcp_server_name,
      })),
      totalCount: totalRows[0]?.count ?? 0,
      filters: { apiKeys, namespaces, servers, tools, statuses },
    };
  }

  private async listApiKeyFilters(input: McpRequestAuditLogListInput) {
    const whereConditions = this.getListWhereConditions({
      ...input,
      apiKeyUuid: undefined,
    });

    return db
      .select({
        uuid: mcpRequestAuditLogsTable.api_key_uuid,
        name: apiKeysTable.name,
        count: count(),
      })
      .from(mcpRequestAuditLogsTable)
      .leftJoin(
        apiKeysTable,
        eq(apiKeysTable.uuid, mcpRequestAuditLogsTable.api_key_uuid),
      )
      .where(and(...whereConditions))
      .groupBy(mcpRequestAuditLogsTable.api_key_uuid, apiKeysTable.name)
      .orderBy(desc(count()));
  }

  private async listNamespaceFilters(input: McpRequestAuditLogListInput) {
    const whereConditions = this.getListWhereConditions({
      ...input,
      namespaceUuid: undefined,
    });

    return db
      .select({
        uuid: mcpRequestAuditLogsTable.namespace_uuid,
        name: namespacesTable.name,
        count: count(),
      })
      .from(mcpRequestAuditLogsTable)
      .leftJoin(
        namespacesTable,
        eq(namespacesTable.uuid, mcpRequestAuditLogsTable.namespace_uuid),
      )
      .where(and(...whereConditions))
      .groupBy(mcpRequestAuditLogsTable.namespace_uuid, namespacesTable.name)
      .orderBy(desc(count()));
  }

  private async listServerFilters(input: McpRequestAuditLogListInput) {
    const whereConditions = this.getListWhereConditions({
      ...input,
      mcpServerUuid: undefined,
      // A tool belongs to a server: choosing one would leave a single server
      toolName: undefined,
    });

    return db
      .select({
        uuid: mcpRequestAuditLogsTable.mcp_server_uuid,
        name: mcpServersTable.name,
        count: count(),
      })
      .from(mcpRequestAuditLogsTable)
      .leftJoin(
        mcpServersTable,
        eq(mcpServersTable.uuid, mcpRequestAuditLogsTable.mcp_server_uuid),
      )
      .where(and(...whereConditions))
      .groupBy(mcpRequestAuditLogsTable.mcp_server_uuid, mcpServersTable.name)
      .orderBy(desc(count()));
  }

  private async listToolFilters(input: McpRequestAuditLogListInput) {
    const whereConditions = this.getListWhereConditions({
      ...input,
      toolName: undefined,
    });

    return db
      .select({
        name: mcpRequestAuditLogsTable.tool_name,
        count: count(),
      })
      .from(mcpRequestAuditLogsTable)
      .where(and(...whereConditions))
      .groupBy(mcpRequestAuditLogsTable.tool_name)
      .orderBy(desc(count()), mcpRequestAuditLogsTable.tool_name)
      .limit(TOOL_CHOICES);
  }

  private async listStatusFilters(input: McpRequestAuditLogListInput) {
    const whereConditions = this.getListWhereConditions({
      ...input,
      status: undefined,
    });

    return db
      .select({
        status: mcpRequestAuditLogsTable.status,
        count: count(),
      })
      .from(mcpRequestAuditLogsTable)
      .where(and(...whereConditions))
      .groupBy(mcpRequestAuditLogsTable.status)
      .orderBy(desc(count()));
  }
}

export const mcpRequestAuditLogsRepository =
  new McpRequestAuditLogsRepository();
