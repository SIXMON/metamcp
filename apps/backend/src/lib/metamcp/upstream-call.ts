import type { RequestOptions } from "@modelcontextprotocol/sdk/shared/protocol.js";
import {
  type CallToolRequest,
  type CallToolResult,
  CompatibilityCallToolResultSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { configService } from "../config.service";
import type { ConnectedClient } from "./client";
import {
  requestWithSessionRecovery,
  type RequestWithSessionRecoveryOptions,
} from "./list-handler-recovery";
import { mcpServerPool } from "./mcp-server-pool";
import type { MetaMCPHandlerContext } from "./metamcp-middleware/functional-middleware";

/**
 * Options of a request made on behalf of a client: the timeouts set by the
 * administrators, the client's cancellation, and the server's progress
 * (which also extends the timeout, when enabled).
 */
export async function upstreamRequestOptions(
  context: Pick<MetaMCPHandlerContext, "signal" | "onProgress">,
): Promise<RequestOptions> {
  const [resetTimeoutOnProgress, timeout, maxTotalTimeout] = await Promise.all([
    configService.getMcpResetTimeoutOnProgress(),
    configService.getMcpTimeout(),
    configService.getMcpMaxTotalTimeout(),
  ]);
  const { signal, onProgress } = context;
  return {
    signal,
    resetTimeoutOnProgress,
    timeout,
    maxTotalTimeout,
    // Servers only report progress when they are asked to
    ...(onProgress || resetTimeoutOnProgress
      ? { onprogress: (progress) => onProgress?.(progress) }
      : {}),
  };
}

/** The client's `_meta` without its progress token: the SDK sets its own. */
export function upstreamMeta(
  meta: CallToolRequest["params"]["_meta"],
): CallToolRequest["params"]["_meta"] {
  if (!meta) return undefined;
  const { progressToken: _token, ...rest } = meta;
  return Object.keys(rest).length > 0 ? rest : undefined;
}

/** Calls a tool of a server, by the name the server knows. */
export async function callUpstreamTool(
  options: Omit<
    RequestWithSessionRecoveryOptions<CallToolResult>,
    "pool" | "sessionId" | "namespaceUuid" | "attempt" | "operation"
  > & {
    context: MetaMCPHandlerContext;
    toolName: string;
    request: CallToolRequest;
  },
): Promise<CallToolResult> {
  const { context, toolName, request, ...recovery } = options;
  const requestOptions = await upstreamRequestOptions(context);
  return requestWithSessionRecovery({
    ...recovery,
    pool: mcpServerPool,
    sessionId: context.sessionId,
    namespaceUuid: context.namespaceUuid,
    operation: `tools/call ${toolName}`,
    attempt: async (session: ConnectedClient) =>
      (await session.client.request(
        {
          method: "tools/call",
          params: {
            name: toolName,
            arguments: request.params.arguments || {},
            _meta: upstreamMeta(request.params._meta),
          },
        },
        CompatibilityCallToolResultSchema,
        requestOptions,
      )) as CallToolResult,
  });
}
