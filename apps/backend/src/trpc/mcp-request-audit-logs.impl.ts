import {
  type AccessPrincipal,
  GetToolUsageRequestSchema,
  GetToolUsageResponseSchema,
  ListMcpRequestAuditLogsRequestSchema,
  ListMcpRequestAuditLogsResponseSchema,
} from "@repo/zod-types";
import { z } from "zod";

import { mcpRequestAuditLogsRepository } from "@/db/repositories/mcp-request-audit-logs.repo";
import { toolUsageRepository } from "@/db/repositories/tool-usage.repo";
import { accessService } from "@/lib/access/access.service";
import logger from "@/utils/logger";

export const mcpRequestAuditLogsImplementations = {
  list: async (
    input: z.infer<typeof ListMcpRequestAuditLogsRequestSchema>,
    principal: AccessPrincipal,
  ): Promise<z.infer<typeof ListMcpRequestAuditLogsResponseSchema>> => {
    try {
      const logs = await mcpRequestAuditLogsRepository.list({
        userId: principal.userId,
        includeAll: principal.isAdmin,
        limit: input.limit,
        offset: input.offset,
        endpointName: input.endpointName,
        apiKeyUuid: input.apiKeyUuid,
        namespaceUuid: input.namespaceUuid,
        status: input.status,
      });

      return logs;
    } catch (error) {
      logger.error("Error fetching MCP request audit logs:", error);
      throw new Error("Failed to fetch MCP request audit logs");
    }
  },

  usage: async (
    input: z.infer<typeof GetToolUsageRequestSchema>,
    principal: AccessPrincipal,
  ): Promise<z.infer<typeof GetToolUsageResponseSchema>> => {
    try {
      return await toolUsageRepository.get(input, {
        userId: principal.userId,
        everyone: principal.isAdmin,
        namespaces: await accessService.accessibleFilter(
          principal,
          "namespace",
        ),
      });
    } catch (error) {
      logger.error("Error computing the usage of tools:", error);
      throw new Error("Failed to compute the usage of tools");
    }
  },
};
