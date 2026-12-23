import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { UriTemplate } from "@modelcontextprotocol/sdk/shared/uriTemplate.js";
import {
  CallToolRequest,
  CallToolRequestSchema,
  GetPromptRequest,
  GetPromptRequestSchema,
  GetPromptResultSchema,
  ListPromptsRequest,
  ListPromptsRequestSchema,
  ListPromptsResultSchema,
  ListResourcesRequest,
  ListResourcesRequestSchema,
  ListResourcesResultSchema,
  ListResourceTemplatesRequest,
  ListResourceTemplatesRequestSchema,
  ListResourceTemplatesResultSchema,
  ListToolsRequest,
  ListToolsRequestSchema,
  ProgressToken,
  Prompt,
  ReadResourceRequest,
  ReadResourceRequestSchema,
  ReadResourceResultSchema,
  RequestMeta,
  Resource,
  ResourceTemplate,
  ServerNotification,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import type { ServerParameters } from "@repo/zod-types";

import logger from "@/utils/logger";

import { namespacesRepository } from "../../db/repositories/namespaces.repo";
import { toolsRepository } from "../../db/repositories/tools.repo";
import { accessService } from "../access/access.service";
import { isServerAllowedInNamespace } from "../access/namespace-composition";
import { getAdminToolsContext } from "../admin-mcp/admin-session-context";
import {
  executeAdminTool,
  getAdminToolsForMcp,
  isExposedAdminToolName,
} from "../admin-mcp/tools-registry";
import { VERSION } from "../version";
import { ConnectedClient } from "./client";
import { getMcpServers } from "./fetch-metamcp";
import { extractForwardedHeaders, mergeHeaders } from "./header-forwarding";
import { requestWithSessionRecovery } from "./list-handler-recovery";
import { mcpServerPool } from "./mcp-server-pool";
import { createAuditCallToolMiddleware } from "./metamcp-middleware/audit-requests.functional";
import {
  createFilterCallToolMiddleware,
  createFilterListToolsMiddleware,
} from "./metamcp-middleware/filter-tools.functional";
import {
  CallToolHandler,
  compose,
  ListToolsHandler,
  MetaMCPHandlerContext,
} from "./metamcp-middleware/functional-middleware";
import { getNamespaceToolMappings } from "./metamcp-middleware/namespace-tool-mappings";
import { resolveToolIdentity } from "./metamcp-middleware/tool-identity";
import {
  createToolOverridesCallToolMiddleware,
  createToolOverridesListToolsMiddleware,
  mapOverrideNameToOriginal,
} from "./metamcp-middleware/tool-overrides.functional";
import { collectPages } from "./pagination";
import { listAllTools, serverSnapshots } from "./server-snapshots";
import { parseToolName } from "./tool-name-parser";
import { toolsSyncCache } from "./tools-sync-cache";
import {
  callUpstreamTool,
  upstreamMeta,
  upstreamRequestOptions,
} from "./upstream-call";
import { sanitizeName } from "./utils";

/**
 * Filter out tools that are overrides of existing tools to prevent duplicates in database
 * Uses the existing tool overrides cache for optimal performance
 */
async function filterOutOverrideTools(
  tools: Tool[],
  namespaceUuid: string,
  serverName: string,
): Promise<Tool[]> {
  if (!tools || tools.length === 0) {
    return tools;
  }

  const filteredTools: Tool[] = [];

  await Promise.allSettled(
    tools.map(async (tool) => {
      try {
        // Check if this tool name is actually an override name for an existing tool
        // by using the existing mapOverrideNameToOriginal function
        const fullToolName = `${sanitizeName(serverName)}__${tool.name}`;
        const originalName = await mapOverrideNameToOriginal(
          fullToolName,
          namespaceUuid,
        );

        // If the original name is different from the current name,
        // this tool is an override and should be filtered out
        if (originalName !== fullToolName) {
          // This is an override, skip it (don't save to database)
          return;
        }

        // This is not an override, include it
        filteredTools.push(tool);
      } catch (error) {
        logger.error(
          `Error checking if tool ${tool.name} is an override:`,
          error,
        );
        // On error, include the tool (fail-safe behavior)
        filteredTools.push(tool);
      }
    }),
  );

  return filteredTools;
}

/** One server's part of an aggregated list. */
interface ServerItems<T> {
  serverUuid: string;
  serverName: string;
  items: T[];
}

/**
 * Two servers of a namespace can expose the same key (a prefixed name when
 * they share a name, or a resource URI). It routes to one of them only: the
 * one with the smallest uuid, so the choice does not depend on which server
 * answered first.
 */
function routeByKey<T>(
  lists: ServerItems<T>[],
  keyOf: (item: T, serverName: string) => string,
): Map<string, string> {
  const owners = new Map<string, string>();
  for (const { serverUuid, serverName, items } of lists) {
    for (const item of items) {
      const key = keyOf(item, serverName);
      const owner = owners.get(key);
      if (owner === undefined || serverUuid < owner) {
        owners.set(key, serverUuid);
      }
    }
  }
  return owners;
}

const prefixed = (serverName: string, name: string): string =>
  `${sanitizeName(serverName)}__${name}`;

/** What request handlers use of the SDK's per-request context. */
interface RequestExtra {
  signal: AbortSignal;
  sendNotification: (notification: ServerNotification) => Promise<void>;
}

/** Name a namespace introduces itself with. */
export const unifiedServerName = (namespaceUuid: string): string =>
  `metamcp-unified-${namespaceUuid}`;

/**
 * What a namespace answers to MCP requests, whatever the version of the
 * protocol they come in: `createServer` serves them in a session, and
 * stateless-http.ts one by one.
 */
export const createRequestHandlers = (
  namespaceUuid: string,
  sessionId: string,
  includeInactiveServers: boolean = false,
  clientRequestHeaders?: Record<string, string>,
  requestContext?: Pick<MetaMCPHandlerContext, "endpointName" | "auth">,
) => {
  // Routing tables, filled by the lists: which server a client-visible tool,
  // prompt or resource belongs to. They remember servers, not connections:
  // the pool may close and reopen those at any time.
  const toolServers = new Map<string, string>();
  let promptServers = new Map<string, string>();
  let resourceServers = new Map<string, string>();
  let templateServers: Array<{ template: UriTemplate; serverUuid: string }> =
    [];

  const ownServerName = unifiedServerName(namespaceUuid);

  // Create the handler context.
  // NOTE: clientRequestHeaders are captured once at session initialisation
  // (StreamableHTTP) or connection time (SSE). They are NOT refreshed on
  // subsequent requests within the same session. This is acceptable because
  // headers like Authorization are stable for a session's lifetime, but
  // callers should be aware of this if session-scoped header staleness
  // could be a concern.
  const handlerContext: MetaMCPHandlerContext = {
    namespaceUuid,
    sessionId,
    clientRequestHeaders,
    endpointName: requestContext?.endpointName || "unknown",
    auth: requestContext?.auth,
  };

  // Every request handler runs through this: while a request runs, the pool
  // never releases the connections of this session as unused. The context it
  // receives carries the client's cancellation, and relays the progress the
  // client asked for.
  const tracked =
    <Req extends { params?: { _meta?: RequestMeta } }, Res>(
      handler: (request: Req, context: MetaMCPHandlerContext) => Promise<Res>,
    ) =>
    (request: Req, extra: RequestExtra): Promise<Res> => {
      const progressToken: ProgressToken | undefined =
        request.params?._meta?.progressToken;
      return mcpServerPool.trackRequest(sessionId, () =>
        handler(request, {
          ...handlerContext,
          signal: extra.signal,
          onProgress:
            progressToken === undefined
              ? undefined
              : (progress) => {
                  extra
                    .sendNotification({
                      method: "notifications/progress",
                      params: { ...progress, progressToken },
                    })
                    .catch((error) =>
                      logger.debug("Could not relay progress:", error),
                    );
                },
        }),
      );
    };

  /**
   * The servers of the namespace, with the headers this session's client
   * forwards to them. Always connect (and reconnect) with these parameters.
   */
  const sessionServers = async (): Promise<
    Record<string, ServerParameters>
  > => {
    const serverParams = await getMcpServers(
      namespaceUuid,
      includeInactiveServers,
    );
    if (!clientRequestHeaders) {
      return serverParams;
    }
    const forwarded = extractForwardedHeaders(
      clientRequestHeaders,
      serverParams,
    );
    return Object.fromEntries(
      Object.entries(serverParams).map(([uuid, params]) => [
        uuid,
        forwarded[uuid]
          ? {
              ...params,
              headers: mergeHeaders(params.headers, forwarded[uuid]),
            }
          : params,
      ]),
    );
  };

  /** The servers to list, in an order that does not change between calls. */
  const serversInOrder = (serverParams: Record<string, ServerParameters>) =>
    Object.entries(serverParams).sort(
      ([uuidA, a], [uuidB, b]) =>
        a.name.localeCompare(b.name) || (uuidA < uuidB ? -1 : 1),
    );

  /**
   * Whether the namespace still exposes a server found in a routing table:
   * since then it may have been removed or disabled, or its share revoked.
   */
  const isExposed = async (serverUuid: string): Promise<boolean> =>
    (await getNamespaceToolMappings(namespaceUuid)).exposes(
      serverUuid,
      includeInactiveServers,
    ) && (await isServerAllowedInNamespace(namespaceUuid, serverUuid));

  /** The connection this session holds to a server, opened when needed. */
  const connectionTo = async (
    serverUuid: string,
  ): Promise<ConnectedClient | undefined> => {
    const held = mcpServerPool.getActiveConnection(sessionId, serverUuid);
    if (held) {
      return held;
    }
    const params = (await sessionServers())[serverUuid];
    if (!params) {
      return undefined;
    }
    const client = await mcpServerPool.getSession(
      sessionId,
      serverUuid,
      params,
      namespaceUuid,
    );
    if (client) {
      serverSnapshots.refreshInBackground(params, client);
    }
    return client;
  };

  /** Sends a request to a server on behalf of the client (see `tracked`). */
  const requestServer = async <T>(
    serverUuid: string,
    operation: string,
    attempt: (active: ConnectedClient) => Promise<T>,
  ): Promise<T> => {
    const session = await connectionTo(serverUuid);
    if (!session) {
      throw new Error(`The server of ${operation} is not available`);
    }
    const serverName = session.client.getServerVersion()?.name || "unknown";
    try {
      return await requestWithSessionRecovery({
        pool: mcpServerPool,
        sessionId,
        serverUuid,
        params: async () => (await sessionServers())[serverUuid],
        namespaceUuid,
        operation,
        serverName,
        session,
        attempt,
      });
    } catch (error) {
      logger.error(`Error on ${operation} through ${serverName}:`, error);
      throw error;
    }
  };

  // Servers this session holds no connection to and that answer from what
  // they listed last (MCP_TOOLS_CACHE_TTL), without being started.
  const snapshotsOf = (serverParams: Record<string, ServerParameters>) => {
    const held = mcpServerPool.getSessionConnections(sessionId) ?? {};
    return serverSnapshots.fresh(
      Object.entries(serverParams)
        .filter(
          ([uuid, params]) => !held[uuid] && serverSnapshots.canUse(params),
        )
        .map(([uuid]) => uuid),
    );
  };

  /**
   * Reads a list from every server of the namespace that has `capability`.
   * A server that fails is left out, loudly: a partial answer beats an error
   * for the other servers, but a silently shorter list goes unnoticed.
   */
  const listFromServers = async <T>(
    operation: string,
    capability: "tools" | "prompts" | "resources",
    list: (active: ConnectedClient, params: ServerParameters) => Promise<T[]>,
    fromSnapshot?: (
      snapshot: NonNullable<
        ReturnType<Awaited<ReturnType<typeof snapshotsOf>>["get"]>
      >,
    ) => T[],
  ): Promise<ServerItems<T>[]> => {
    const serverParams = await sessionServers();
    const snapshots = await snapshotsOf(serverParams);
    const failedServers: string[] = [];

    const lists = await Promise.all(
      serversInOrder(serverParams).map(
        async ([serverUuid, params]): Promise<ServerItems<T> | undefined> => {
          // The namespace itself, added as one of its own servers
          if (params.name === ownServerName) return undefined;

          const snapshot = snapshots.get(serverUuid);
          if (snapshot) {
            if (
              snapshot.serverInfo?.name === ownServerName ||
              !snapshot.capabilities[capability]
            ) {
              return undefined;
            }
            if (fromSnapshot) {
              return {
                serverUuid,
                serverName: params.name || snapshot.serverInfo?.name || "",
                items: fromSnapshot(snapshot),
              };
            }
          }

          let serverName = params.name;
          try {
            const session = await mcpServerPool.getSession(
              sessionId,
              serverUuid,
              params,
              namespaceUuid,
            );
            if (!session) {
              throw new Error(
                "no session available (error state, connection cap, or server unreachable)",
              );
            }
            const reportedName = session.client.getServerVersion()?.name;
            if (reportedName === ownServerName) {
              logger.info(
                `${operation}: skipping the namespace's own server "${reportedName}"`,
              );
              return undefined;
            }
            if (!session.client.getServerCapabilities()?.[capability]) {
              return undefined;
            }
            // Use name assigned by user, fallback to name from server
            serverName = params.name || reportedName || "";

            const items = await requestWithSessionRecovery({
              pool: mcpServerPool,
              sessionId,
              serverUuid,
              params,
              namespaceUuid,
              operation,
              serverName,
              session,
              attempt: (active) => list(active, params),
            });
            return { serverUuid, serverName, items };
          } catch (error) {
            logger.error(
              `${operation}: server ${serverName || serverUuid} is left out of the response:`,
              error,
            );
            failedServers.push(serverName || serverUuid);
            return undefined;
          }
        },
      ),
    );

    if (failedServers.length > 0) {
      logger.error(
        `${operation} DEGRADED for namespace ${namespaceUuid}: ${failedServers.length}/${Object.keys(serverParams).length} backend server(s) failed (${failedServers.join(", ")})`,
      );
    }
    return lists.filter((entry) => entry !== undefined);
  };

  /** Stores the tools a server lists, when they changed. */
  const syncTools = async (
    params: ServerParameters,
    tools: Tool[],
  ): Promise<void> => {
    try {
      if (!toolsSyncCache.hasChanged(params.uuid, tools)) {
        return;
      }
      // Original names only (never override names)
      const toolsToSave = await filterOutOverrideTools(
        tools,
        namespaceUuid,
        params.name,
      );
      if (toolsToSave.length === 0) {
        return;
      }
      // Tools come straight from the upstream server here (not from a
      // client), so no per-user check applies.
      await toolsRepository.syncTools({
        tools: toolsToSave,
        mcpServerUuid: params.uuid,
      });
      // Update cache once stored (a failed write is retried)
      toolsSyncCache.update(params.uuid, tools);
    } catch (error) {
      logger.error(
        `Error syncing tools to database for server ${params.name}:`,
        error,
      );
    }
  };

  /** The tools of a server, recorded for the sessions to come. */
  const listToolsOf = async (
    active: ConnectedClient,
    params: ServerParameters,
  ): Promise<Tool[]> => {
    const epoch = serverSnapshots.epoch(params.uuid);
    const tools = await listAllTools(active);
    void serverSnapshots.record(params, active, tools, epoch);
    if (epoch === serverSnapshots.epoch(params.uuid)) {
      await syncTools(params, tools);
    }
    return tools;
  };

  // Original List Tools Handler
  const originalListToolsHandler: ListToolsHandler = async () => {
    // Cold-start warmup: if pool has 0 idle + 0 active sessions but servers
    // exist in DB, trigger a blocking warmup before tools/list responds.
    // This prevents 0-tool responses after idle timeout expires all connections.
    // Warm pool only: otherwise getSession() opens the connections.
    if (mcpServerPool.isWarm) {
      const poolStatus = mcpServerPool.getPoolStatus();
      const serverParams = await sessionServers();
      if (
        poolStatus.idle === 0 &&
        poolStatus.active === 0 &&
        Object.keys(serverParams).length > 0
      ) {
        for (const uuid of Object.keys(serverParams)) {
          await mcpServerPool.resetServerErrorState(uuid);
        }
        await mcpServerPool.ensureIdleSessions(serverParams, namespaceUuid);
      }
    }

    const lists = await listFromServers(
      "tools/list",
      "tools",
      listToolsOf,
      (snapshot) => snapshot.tools,
    );

    const owners = routeByKey(lists, (tool, serverName) =>
      prefixed(serverName, tool.name),
    );
    const listed = new Set<string>();
    const tools: Tool[] = [];
    for (const { serverUuid, serverName, items } of lists) {
      for (const tool of items) {
        const name = prefixed(serverName, tool.name);
        if (owners.get(name) !== serverUuid) {
          logger.warn(
            `tools/list: tool name ${name} is exposed by several servers of namespace ${namespaceUuid}; server ${serverUuid} is ignored for it. Give the servers distinct names.`,
          );
          continue;
        }
        if (listed.has(name)) continue;
        listed.add(name);
        toolServers.set(name, serverUuid);
        tools.push({ ...tool, name });
      }
    }
    return { tools };
  };

  /** Looks for the server of a tool this session has not listed. */
  const findToolServer = async (
    name: string,
    serverPrefix: string,
    originalToolName: string,
  ): Promise<string | undefined> => {
    // Smallest uuid first, like tools/list does when several servers share
    // a name.
    const candidates = Object.entries(await sessionServers()).sort(
      ([a], [b]) => (a < b ? -1 : 1),
    );
    for (const [serverUuid, params] of candidates) {
      // Don't open connections to servers the tool name rules out
      if (params.name && sanitizeName(params.name) !== serverPrefix) {
        continue;
      }
      try {
        const session = await mcpServerPool.getSession(
          sessionId,
          serverUuid,
          params,
          namespaceUuid,
        );
        if (!session?.client.getServerCapabilities()?.tools) continue;
        const serverName =
          params.name || session.client.getServerVersion()?.name || "";
        if (sanitizeName(serverName) !== serverPrefix) continue;

        const tools = await requestWithSessionRecovery({
          pool: mcpServerPool,
          sessionId,
          serverUuid,
          params,
          namespaceUuid,
          operation: "tools/list",
          serverName,
          session,
          attempt: (active) => listToolsOf(active, params),
        });
        if (tools.some((tool) => tool.name === originalToolName)) {
          toolServers.set(name, serverUuid);
          return serverUuid;
        }
      } catch (error) {
        logger.error(
          `Error looking for tool ${name} on server ${params.name}:`,
          error,
        );
      }
    }
    return undefined;
  };

  // Original Call Tool Handler
  const originalCallToolHandler: CallToolHandler = async (request, context) => {
    const { name } = request.params;

    // Parse the tool name using shared utility
    const parsed = parseToolName(name);
    if (!parsed) {
      throw new Error(`Invalid tool name format: ${name}`);
    }

    const serverUuid =
      toolServers.get(name) ??
      (await findToolServer(name, parsed.serverName, parsed.originalToolName));
    if (!serverUuid) {
      throw new Error(`Unknown tool: ${name}`);
    }
    if (!(await isExposed(serverUuid))) {
      toolServers.delete(name);
      throw new Error(`Unknown tool: ${name}`);
    }

    const session = await connectionTo(serverUuid);
    if (!session) {
      throw new Error(`The server of tool ${name} is not available`);
    }
    try {
      return await callUpstreamTool({
        context,
        request,
        toolName: parsed.originalToolName,
        serverUuid,
        serverName: parsed.serverName,
        params: async () => (await sessionServers())[serverUuid],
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
  };

  // Compose middleware with handlers - this is the Express-like functional
  // approach. The first one is the outermost. The filter knows tools by their
  // original names, so it runs next to the handler: before the overrides on
  // the way out of a list, after them on the way in to a call.
  const listToolsWithMiddleware = compose(
    createToolOverridesListToolsMiddleware(),
    createFilterListToolsMiddleware(),
  )(originalListToolsHandler);

  const callToolWithMiddleware = compose(
    createAuditCallToolMiddleware({ resolveToolIdentity }),
    createToolOverridesCallToolMiddleware(),
    createFilterCallToolMiddleware({
      customErrorMessage: (toolName, reason) =>
        `Access denied to tool "${toolName}": ${reason}`,
    }),
  )(originalCallToolHandler);

  const listToolsHandler = tracked(
    async (request: ListToolsRequest, context) => {
      const result = await listToolsWithMiddleware(request, context);
      const adminContext = getAdminToolsContext(sessionId);

      if (adminContext?.enabled && adminContext.userId) {
        // Re-resolved on every listing: tools reflect the caller's current role.
        const principal = await accessService.getPrincipal(adminContext.userId);
        if (principal) {
          result.tools.push(...getAdminToolsForMcp(principal));
        }
      }

      return result;
    },
  );

  // Admin tool calls are audited like any other tool call.
  const callAdminToolWithAudit = createAuditCallToolMiddleware()(async (
    request,
  ) => {
    const adminContext = getAdminToolsContext(sessionId);
    if (!adminContext?.enabled || !adminContext.userId) {
      throw new Error(
        `Access denied to MetaMCP admin tool: ${request.params.name}`,
      );
    }

    return executeAdminTool(
      request.params.name,
      adminContext.userId,
      request.params.arguments,
    );
  });

  const callToolHandler = tracked(async (request: CallToolRequest, context) => {
    if (isExposedAdminToolName(request.params.name)) {
      return await callAdminToolWithAudit(request, context);
    }

    return await callToolWithMiddleware(request, context);
  });

  const listPrompts = async (meta?: RequestMeta): Promise<Prompt[]> => {
    const lists = await listFromServers("prompts/list", "prompts", (active) =>
      collectPages(async (cursor) => {
        const result = await active.client.request(
          { method: "prompts/list", params: { cursor, _meta: meta } },
          ListPromptsResultSchema,
        );
        return { items: result.prompts, nextCursor: result.nextCursor };
      }),
    );
    promptServers = routeByKey(lists, (prompt, serverName) =>
      prefixed(serverName, prompt.name),
    );
    return lists.flatMap(({ serverUuid, serverName, items }) =>
      items
        .map((prompt) => ({
          ...prompt,
          name: prefixed(serverName, prompt.name),
          description: prompt.description || "",
        }))
        .filter((prompt) => promptServers.get(prompt.name) === serverUuid),
    );
  };

  const listResources = async (meta?: RequestMeta): Promise<Resource[]> => {
    const lists = await listFromServers(
      "resources/list",
      "resources",
      (active) =>
        collectPages(async (cursor) => {
          const result = await active.client.request(
            { method: "resources/list", params: { cursor, _meta: meta } },
            ListResourcesResultSchema,
          );
          return { items: result.resources, nextCursor: result.nextCursor };
        }),
    );
    resourceServers = routeByKey(lists, (resource) => resource.uri);
    return lists.flatMap(({ serverUuid, items }) =>
      items
        .filter((resource) => resourceServers.get(resource.uri) === serverUuid)
        .map((resource) => ({ ...resource, name: resource.name || "" })),
    );
  };

  const listResourceTemplates = async (
    meta?: RequestMeta,
  ): Promise<ResourceTemplate[]> => {
    const lists = await listFromServers(
      "resources/templates/list",
      "resources",
      (active) =>
        collectPages(async (cursor) => {
          const result = await active.client.request(
            {
              method: "resources/templates/list",
              params: { cursor, _meta: meta },
            },
            ListResourceTemplatesResultSchema,
          );
          return {
            items: result.resourceTemplates,
            nextCursor: result.nextCursor,
          };
        }),
    );
    templateServers = lists.flatMap(({ serverUuid, items }) =>
      items.flatMap(({ uriTemplate }) => {
        try {
          return [{ template: new UriTemplate(uriTemplate), serverUuid }];
        } catch (error) {
          logger.warn(
            `Ignoring the invalid resource template of server ${serverUuid}:`,
            error,
          );
          return [];
        }
      }),
    );
    return lists.flatMap(({ items }) =>
      items.map((template) => ({ ...template, name: template.name || "" })),
    );
  };

  /** The server a resource URI matches a template of. */
  const serverOfTemplate = (uri: string): string | undefined =>
    templateServers.find(({ template }) => {
      try {
        return template.match(uri) !== null;
      } catch {
        // Too long to be matched
        return false;
      }
    })?.serverUuid;

  // List Prompts Handler
  const listPromptsHandler = tracked(async (request: ListPromptsRequest) => ({
    // Complete list: no further page
    prompts: await listPrompts(upstreamMeta(request.params?._meta)),
  }));

  // Get Prompt Handler
  const getPromptHandler = tracked(
    async (request: GetPromptRequest, context) => {
      const { name } = request.params;
      const parsed = parseToolName(name);
      if (!parsed) {
        throw new Error(`Invalid prompt name format: ${name}`);
      }
      // A client may ask for a prompt it knows without listing them first
      if (!promptServers.has(name)) {
        await listPrompts();
      }
      const serverUuid = promptServers.get(name);
      if (!serverUuid || !(await isExposed(serverUuid))) {
        throw new Error(`Unknown prompt: ${name}`);
      }

      const options = await upstreamRequestOptions(context);
      return requestServer(serverUuid, `prompts/get ${name}`, (active) =>
        active.client.request(
          {
            method: "prompts/get",
            params: {
              name: parsed.originalToolName,
              arguments: request.params.arguments || {},
              _meta: upstreamMeta(request.params._meta),
            },
          },
          GetPromptResultSchema,
          options,
        ),
      );
    },
  );

  // List Resources Handler
  const listResourcesHandler = tracked(
    async (request: ListResourcesRequest) => ({
      // Complete list: no further page
      resources: await listResources(upstreamMeta(request.params?._meta)),
    }),
  );

  // Read Resource Handler
  const readResourceHandler = tracked(
    async (request: ReadResourceRequest, context) => {
      const { uri } = request.params;
      const serverOf = () => resourceServers.get(uri) ?? serverOfTemplate(uri);
      // A client may read a resource it knows without listing them first
      let serverUuid = serverOf();
      if (!serverUuid) {
        await Promise.all([listResources(), listResourceTemplates()]);
        serverUuid = serverOf();
      }
      if (!serverUuid || !(await isExposed(serverUuid))) {
        throw new Error(`Unknown resource: ${uri}`);
      }

      const options = await upstreamRequestOptions(context);
      return requestServer(serverUuid, `resources/read ${uri}`, (active) =>
        active.client.request(
          {
            method: "resources/read",
            params: { uri, _meta: upstreamMeta(request.params._meta) },
          },
          ReadResourceResultSchema,
          options,
        ),
      );
    },
  );

  // List Resource Templates Handler
  const listResourceTemplatesHandler = tracked(
    async (request: ListResourceTemplatesRequest) => ({
      // Complete list: no further page
      resourceTemplates: await listResourceTemplates(
        upstreamMeta(request.params?._meta),
      ),
    }),
  );

  const cleanup = async () => {
    // Cleanup is now handled by the pool
    await mcpServerPool.cleanupSession(sessionId);
  };

  return {
    handlers: {
      "tools/list": listToolsHandler,
      "tools/call": callToolHandler,
      "prompts/list": listPromptsHandler,
      "prompts/get": getPromptHandler,
      "resources/list": listResourcesHandler,
      "resources/templates/list": listResourceTemplatesHandler,
      "resources/read": readResourceHandler,
    },
    cleanup,
  };
};

export type MetaMcpRequestHandlers = ReturnType<
  typeof createRequestHandlers
>["handlers"];

/** The MCP server of one client session (protocol 2025-11-25 and before). */
export const createServer = async (
  namespaceUuid: string,
  sessionId: string,
  includeInactiveServers: boolean = false,
  clientRequestHeaders?: Record<string, string>,
  requestContext?: Pick<MetaMCPHandlerContext, "endpointName" | "auth">,
) => {
  const namespace = await namespacesRepository.findByUuid(namespaceUuid);
  const { handlers, cleanup } = createRequestHandlers(
    namespaceUuid,
    sessionId,
    includeInactiveServers,
    clientRequestHeaders,
    requestContext,
  );

  const server = new Server(
    { name: unifiedServerName(namespaceUuid), version: VERSION },
    {
      capabilities: { prompts: {}, resources: {}, tools: {} },
      instructions: namespace?.description ?? undefined,
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, handlers["tools/list"]);
  server.setRequestHandler(CallToolRequestSchema, handlers["tools/call"]);
  server.setRequestHandler(ListPromptsRequestSchema, handlers["prompts/list"]);
  server.setRequestHandler(GetPromptRequestSchema, handlers["prompts/get"]);
  server.setRequestHandler(
    ListResourcesRequestSchema,
    handlers["resources/list"],
  );
  server.setRequestHandler(
    ListResourceTemplatesRequestSchema,
    handlers["resources/templates/list"],
  );
  server.setRequestHandler(
    ReadResourceRequestSchema,
    handlers["resources/read"],
  );

  return { server, cleanup, internalSessionId: sessionId };
};
