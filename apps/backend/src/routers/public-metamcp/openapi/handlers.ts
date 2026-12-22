import { Tool } from "@modelcontextprotocol/sdk/types.js";

import logger from "@/utils/logger";

import { getMcpServers } from "../../../lib/metamcp/fetch-metamcp";
import { requestWithSessionRecovery } from "../../../lib/metamcp/list-handler-recovery";
import { mcpServerPool } from "../../../lib/metamcp/mcp-server-pool";
import { createAuditCallToolMiddleware } from "../../../lib/metamcp/metamcp-middleware/audit-requests.functional";
import {
  createFilterCallToolMiddleware,
  createFilterListToolsMiddleware,
} from "../../../lib/metamcp/metamcp-middleware/filter-tools.functional";
import {
  CallToolHandler,
  compose,
  ListToolsHandler,
  MetaMCPHandlerContext,
} from "../../../lib/metamcp/metamcp-middleware/functional-middleware";
import { getNamespaceToolMappings } from "../../../lib/metamcp/metamcp-middleware/namespace-tool-mappings";
import { resolveToolIdentity } from "../../../lib/metamcp/metamcp-middleware/tool-identity";
import {
  createToolOverridesCallToolMiddleware,
  createToolOverridesListToolsMiddleware,
} from "../../../lib/metamcp/metamcp-middleware/tool-overrides.functional";
import {
  listAllTools,
  serverSnapshots,
} from "../../../lib/metamcp/server-snapshots";
import { parseToolName } from "../../../lib/metamcp/tool-name-parser";
import {
  callUpstreamTool,
  upstreamRequestOptions,
} from "../../../lib/metamcp/upstream-call";
import { sanitizeName } from "../../../lib/metamcp/utils";

// Original List Tools Handler (adapted from metamcp-proxy.ts)
export const createOriginalListToolsHandler = (
  includeInactiveServers: boolean = false,
): ListToolsHandler => {
  return async (_request, context) => {
    const serverParams = await getMcpServers(
      context.namespaceUuid,
      includeInactiveServers,
    );
    const { sessionId, namespaceUuid } = context;

    // Servers without a connection are listed from their snapshot, without
    // being started (MCP_TOOLS_CACHE_TTL)
    const held = mcpServerPool.getSessionConnections(sessionId) ?? {};
    const snapshots = await serverSnapshots.fresh(
      Object.entries(serverParams)
        .filter(
          ([uuid, params]) => !held[uuid] && serverSnapshots.canUse(params),
        )
        .map(([uuid]) => uuid),
    );

    // Smallest uuid first: it owns a name several servers expose
    const lists = await Promise.all(
      Object.entries(serverParams)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(async ([serverUuid, params]): Promise<Tool[]> => {
          const withPrefix = (tools: Tool[], serverName: string) =>
            tools.map((tool) => ({
              ...tool,
              name: `${sanitizeName(serverName)}__${tool.name}`,
            }));

          const snapshot = snapshots.get(serverUuid);
          if (snapshot) {
            return snapshot.capabilities.tools
              ? withPrefix(
                  snapshot.tools,
                  params.name || snapshot.serverInfo?.name || "",
                )
              : [];
          }

          try {
            const session = await mcpServerPool.getSession(
              sessionId,
              serverUuid,
              params,
              namespaceUuid,
            );
            if (!session?.client.getServerCapabilities()?.tools) return [];

            // Use name assigned by user, fallback to name from server
            const serverName =
              params.name || session.client.getServerVersion()?.name || "";
            const options = await upstreamRequestOptions(context);
            const tools = await requestWithSessionRecovery({
              pool: mcpServerPool,
              sessionId,
              serverUuid,
              params,
              namespaceUuid,
              operation: "tools/list",
              serverName,
              session,
              attempt: (active) => listAllTools(active, options),
            });
            return withPrefix(tools, serverName);
          } catch (error) {
            logger.error(`Error fetching tools from: ${params.name}`, error);
            return [];
          }
        }),
    );

    const tools = new Map<string, Tool>();
    for (const tool of lists.flat()) {
      if (!tools.has(tool.name)) tools.set(tool.name, tool);
    }
    return { tools: [...tools.values()] };
  };
};

// Original Call Tool Handler (adapted from metamcp-proxy.ts)
export const createOriginalCallToolHandler = (): CallToolHandler => {
  return async (request, context) => {
    const { name } = request.params;
    const { sessionId, namespaceUuid } = context;

    const parsed = parseToolName(name);
    if (!parsed) {
      throw new Error(`Invalid tool name format: ${name}`);
    }

    // The server that has this tool, then the other ones of that name
    const mappings = await getNamespaceToolMappings(namespaceUuid);
    const known = mappings.tool(name)?.serverUuid;
    const candidates = Object.entries(await getMcpServers(namespaceUuid)).sort(
      ([a], [b]) => {
        if (a === known) return -1;
        if (b === known) return 1;
        return a < b ? -1 : 1;
      },
    );

    for (const [serverUuid, params] of candidates) {
      // Don't open connections to servers the tool name rules out
      if (params.name && sanitizeName(params.name) !== parsed.serverName) {
        continue;
      }

      const session = await mcpServerPool.getSession(
        sessionId,
        serverUuid,
        params,
        namespaceUuid,
      );
      if (!session?.client.getServerCapabilities()?.tools) continue;

      // Use name assigned by user, fallback to name from server
      const serverName =
        params.name || session.client.getServerVersion()?.name || "";
      if (sanitizeName(serverName) !== parsed.serverName) continue;

      try {
        return await callUpstreamTool({
          context,
          request,
          toolName: parsed.originalToolName,
          serverUuid,
          serverName,
          params,
          session,
        });
      } catch (error) {
        logger.error(
          `Error calling tool "${name}" through ${
            session.client.getServerVersion()?.name || "unknown"
          }:`,
          error,
        );
        throw error;
      }
    }

    throw new Error(`Unknown tool: ${name}`);
  };
};

// Helper function to create middleware-enabled handlers
export const createMiddlewareEnabledHandlers = (
  sessionId: string,
  namespaceUuid: string,
  requestContext?: Pick<
    MetaMCPHandlerContext,
    "endpointName" | "auth" | "signal"
  >,
) => {
  // Create the handler context
  const handlerContext: MetaMCPHandlerContext = {
    namespaceUuid,
    sessionId,
    endpointName: requestContext?.endpointName || "unknown",
    auth: requestContext?.auth,
    signal: requestContext?.signal,
  };

  // Compose middleware with handlers (same order as metamcp-proxy.ts)
  const listToolsWithMiddleware = compose(
    createToolOverridesListToolsMiddleware(),
    createFilterListToolsMiddleware(),
  )(createOriginalListToolsHandler());

  const callToolWithMiddleware = compose(
    createAuditCallToolMiddleware({ resolveToolIdentity }),
    createToolOverridesCallToolMiddleware(),
    createFilterCallToolMiddleware({
      customErrorMessage: (toolName, reason) =>
        `Access denied to tool "${toolName}": ${reason}`,
    }),
  )(createOriginalCallToolHandler());

  return {
    handlerContext,
    listToolsWithMiddleware,
    callToolWithMiddleware,
  };
};
