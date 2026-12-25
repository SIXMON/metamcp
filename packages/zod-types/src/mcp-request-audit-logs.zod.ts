import { z } from "zod";

export const McpRequestAuditLogStatusSchema = z.enum(["SUCCESS", "ERROR"]);

export const ListMcpRequestAuditLogsRequestSchema = z.object({
  limit: z.number().int().positive().max(500).optional(),
  offset: z.number().int().min(0).optional(),
  endpointName: z.string().optional(),
  apiKeyUuid: z.string().uuid().optional(),
  namespaceUuid: z.string().uuid().optional(),
  mcpServerUuid: z.string().uuid().optional(),
  toolName: z.string().optional(),
  status: McpRequestAuditLogStatusSchema.optional(),
  /** Calls made from this moment on, and before the other one. */
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

export const McpRequestAuditLogEntrySchema = z.object({
  uuid: z.string().uuid(),
  created_at: z.date(),
  endpoint_name: z.string(),
  namespace_uuid: z.string().uuid().nullable(),
  namespace_name: z.string().nullable(),
  session_id: z.string(),
  auth_method: z.string(),
  api_key_uuid: z.string().uuid().nullable(),
  api_key_name: z.string().nullable(),
  api_key_user_id: z.string().nullable(),
  oauth_user_id: z.string().nullable(),
  mcp_server_uuid: z.string().uuid().nullable(),
  mcp_server_name: z.string().nullable(),
  tool_name: z.string(),
  status: McpRequestAuditLogStatusSchema,
  duration_ms: z.number().int(),
  error_message: z.string().nullable(),
});

export const ListMcpRequestAuditLogsResponseSchema = z.object({
  logs: z.array(McpRequestAuditLogEntrySchema),
  totalCount: z.number().int().min(0),
  filters: z.object({
    apiKeys: z.array(
      z.object({
        uuid: z.string().uuid().nullable(),
        name: z.string().nullable(),
        count: z.number().int().min(0),
      }),
    ),
    namespaces: z.array(
      z.object({
        uuid: z.string().uuid().nullable(),
        name: z.string().nullable(),
        count: z.number().int().min(0),
      }),
    ),
    servers: z.array(
      z.object({
        uuid: z.string().uuid().nullable(),
        name: z.string().nullable(),
        count: z.number().int().min(0),
      }),
    ),
    /** The most called ones. */
    tools: z.array(
      z.object({ name: z.string(), count: z.number().int().min(0) }),
    ),
    statuses: z.array(
      z.object({
        status: McpRequestAuditLogStatusSchema,
        count: z.number().int().min(0),
      }),
    ),
  }),
});

/** What each period counts, up to now: the current hour or day included. */
export const USAGE_PERIODS = {
  "24h": { bucket: "hour", buckets: 24 },
  "7d": { bucket: "day", buckets: 7 },
  "30d": { bucket: "day", buckets: 30 },
  "90d": { bucket: "day", buckets: 90 },
} as const;

export const UsagePeriodSchema = z.enum(["24h", "7d", "30d", "90d"]);

export const GetToolUsageRequestSchema = z.object({
  period: UsagePeriodSchema,
  namespaceUuid: z.string().uuid().optional(),
  /** IANA name: where the days of the user start. */
  timeZone: z.string().max(64).optional(),
});

const UsageCountsSchema = z.object({
  calls: z.number().int().min(0),
  errors: z.number().int().min(0),
  /** Null without any call. */
  medianMs: z.number().nullable(),
  p95Ms: z.number().nullable(),
});

export const ToolUsageSchema = UsageCountsSchema.extend({
  serverUuid: z.string().uuid().nullable(),
  serverName: z.string().nullable(),
  toolName: z.string(),
  lastCalledAt: z.date(),
});

export const UnusedToolsSchema = z.object({
  namespaceUuid: z.string().uuid(),
  namespaceName: z.string(),
  /** Tools the namespace offers to MCP clients. */
  toolCount: z.number().int().min(0),
  tools: z.array(
    z.object({
      serverUuid: z.string().uuid(),
      serverName: z.string(),
      toolName: z.string(),
      /** Estimated size of the definition sent to the clients. */
      tokens: z.number().int().min(0),
    }),
  ),
});

export const GetToolUsageResponseSchema = z.object({
  /** Whether the calls of everybody are counted, or only the user's. */
  everyone: z.boolean(),
  /** The oldest call still recorded. */
  recordedSince: z.date().nullable(),
  summary: UsageCountsSchema,
  /** The same length of time just before; null when not fully recorded. */
  previous: UsageCountsSchema.nullable(),
  series: z.array(
    z.object({
      start: z.date(),
      calls: z.number().int().min(0),
      errors: z.number().int().min(0),
    }),
  ),
  /** The most called first. */
  tools: z.array(ToolUsageSchema),
  unused: z.array(UnusedToolsSchema),
  /** Namespaces to filter on. */
  namespaces: z.array(z.object({ uuid: z.string().uuid(), name: z.string() })),
});

export type UsagePeriod = z.infer<typeof UsagePeriodSchema>;
export type GetToolUsageRequest = z.infer<typeof GetToolUsageRequestSchema>;
export type GetToolUsageResponse = z.infer<typeof GetToolUsageResponseSchema>;
export type ToolUsage = z.infer<typeof ToolUsageSchema>;
export type UnusedTools = z.infer<typeof UnusedToolsSchema>;

export type McpRequestAuditLogStatus = z.infer<
  typeof McpRequestAuditLogStatusSchema
>;
export type ListMcpRequestAuditLogsRequest = z.infer<
  typeof ListMcpRequestAuditLogsRequestSchema
>;
export type McpRequestAuditLogEntry = z.infer<
  typeof McpRequestAuditLogEntrySchema
>;
export type ListMcpRequestAuditLogsResponse = z.infer<
  typeof ListMcpRequestAuditLogsResponseSchema
>;
