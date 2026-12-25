import { randomUUID } from "node:crypto";

import { toNodeHandler } from "@modelcontextprotocol/node";
import type { ServerNotification } from "@modelcontextprotocol/sdk/types.js";
import {
  type CacheHint,
  createMcpHandler,
  Server,
} from "@modelcontextprotocol/server";
import type express from "express";

import type { ApiKeyAuthenticatedRequest } from "@/middleware/api-key-oauth.middleware";
import logger from "@/utils/logger";

import { namespacesRepository } from "../../db/repositories/namespaces.repo";
import { requestIdentity } from "../../lib/access/mcp-session-binding";
import {
  clearAdminToolsContext,
  setAdminToolsContext,
} from "../../lib/admin-mcp/admin-session-context";
import { buildAdminToolsOptions } from "../../lib/admin-mcp/build-admin-tools-options";
import { sendError } from "../../lib/errors";
import { getMcpServers } from "../../lib/metamcp/fetch-metamcp";
import {
  extractClientHeaders,
  extractForwardedHeaders,
} from "../../lib/metamcp/header-forwarding";
import { listChangesOf } from "../../lib/metamcp/list-changes";
import {
  createRequestHandlers,
  unifiedServerName,
} from "../../lib/metamcp/metamcp-proxy";
import { clientAddress } from "../../lib/request-context";
import { SessionLifetimeManagerImpl } from "../../lib/session-lifetime-manager";
import { VERSION } from "../../lib/version";
import {
  callerContext,
  MAX_SESSIONS_PER_CLIENT,
  SESSION_IDLE_TIMEOUT_MS,
} from "./caller-context";

/**
 * Protocol 2026-07-28 on the public endpoints. It has no handshake and no
 * session: every request stands alone, and says in a header which version
 * it speaks. Clients of the previous versions, which open a session, are
 * served by streamable-http.ts at the same address.
 *
 * The connections to the servers of the namespace stay open between the
 * requests of a caller, as in a session. They are never shared with anybody
 * else: see `workspaceKey`.
 */

const FIRST_STATELESS_VERSION = "2026-07-28";

/** Whether the request speaks a version of the protocol without sessions. */
export function isStatelessRequest(req: express.Request): boolean {
  const version = req.headers["mcp-protocol-version"];
  return (
    typeof version === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(version) &&
    version >= FIRST_STATELESS_VERSION
  );
}

/**
 * How long clients may keep a list without asking again. Those that listen
 * to changes (`subscriptions/listen`) hear about them at once.
 */
const LIST_CACHE: CacheHint = { ttlMs: 60_000, cacheScope: "private" };

type RequestHandlers = ReturnType<typeof createRequestHandlers>;

/** What a caller keeps from one request to the next. */
interface Workspace extends RequestHandlers {
  owner: string;
  key: string;
}

const workspaces = new SessionLifetimeManagerImpl<Workspace>(
  "stateless client",
  { idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS },
);

/** The workspace of each key. Ids are logged, and keys hold credentials. */
const workspaceIds = new Map<string, string>();

async function closeWorkspace(id: string): Promise<void> {
  const workspace = workspaces.getSession(id);
  if (workspace) workspaceIds.delete(workspace.key);
  workspaces.removeSession(id);
  clearAdminToolsContext(id);
  await workspace?.cleanup();
}

workspaces.startCleanupTimer(closeWorkspace);

/**
 * Who is calling. Nothing but the address tells anonymous callers apart;
 * those of one address share their connections.
 */
function ownerOf(req: ApiKeyAuthenticatedRequest): string {
  const identity = requestIdentity(req);
  return identity === "anonymous"
    ? `${req.endpointName}:${clientAddress(req) ?? "unknown"}`
    : identity;
}

/**
 * Requests share the connections to the servers when they come from the
 * same caller, on the same endpoint, with the same values in the headers
 * the servers receive (forward_headers): those may be other credentials.
 */
function workspaceKey(
  req: ApiKeyAuthenticatedRequest,
  forwarded: Record<string, Record<string, string>>,
): string {
  return JSON.stringify([
    ownerOf(req),
    req.endpointName,
    req.namespaceUuid,
    req.endpoint.enable_tool_search,
    Object.entries(forwarded)
      .map(([server, headers]) => [server, Object.entries(headers).sort()])
      .sort(),
  ]);
}

/** Makes room for one more workspace of the caller (MAX_SESSIONS_PER_CLIENT). */
function makeRoom(owner: string): void {
  if (MAX_SESSIONS_PER_CLIENT === 0) return;
  const owned = [...workspaces.getAllSessions()]
    .filter(([, workspace]) => workspace.owner === owner)
    .map(([id]) => id);
  if (owned.length < MAX_SESSIONS_PER_CLIENT) return;
  const victim = workspaces.leastRecentlyUsed(owned);
  if (!victim) {
    throw new Error("Too many requests in progress for this client.");
  }
  closeWorkspace(victim).catch((error) =>
    logger.error(`Error closing the connections of ${victim}:`, error),
  );
}

/** The caller's workspace, held until the response is sent. */
async function openWorkspace(
  req: ApiKeyAuthenticatedRequest,
  res: express.Response,
): Promise<Workspace> {
  const [servers, adminTools] = await Promise.all([
    getMcpServers(req.namespaceUuid),
    buildAdminToolsOptions(req.endpoint, req),
  ]);
  const headers = extractClientHeaders(req.headers, {
    withoutCredentials:
      req.endpoint.enable_api_key_auth || req.endpoint.enable_oauth,
  });
  const key = workspaceKey(req, extractForwardedHeaders(headers, servers));
  const id = workspaceIds.get(key) ?? `stateless-${randomUUID()}`;

  let workspace = workspaces.getSession(id);
  if (!workspace) {
    const owner = ownerOf(req);
    makeRoom(owner);
    workspace = {
      owner,
      key,
      ...createRequestHandlers(
        req.namespaceUuid,
        id,
        false,
        headers,
        callerContext(req),
      ),
    };
    workspaces.addSession(id, workspace);
    workspaceIds.set(key, id);
  }
  // A client that left already will not close its response again
  if (!res.destroyed) workspaces.trackRequest(id, res);
  // Checked on every request: the rights of the caller may have changed
  if (adminTools) {
    setAdminToolsContext(id, adminTools);
  } else {
    clearAdminToolsContext(id);
  }
  return workspace;
}

/** The MCP server that answers one request. */
async function serverFor(
  req: ApiKeyAuthenticatedRequest,
  res: express.Response,
): Promise<Server> {
  const namespace =
    req.headers["mcp-method"] === "server/discover"
      ? await namespacesRepository.findByUuid(req.namespaceUuid)
      : undefined;
  const server = new Server(
    { name: unifiedServerName(req.namespaceUuid), version: VERSION },
    {
      capabilities: {
        tools: { listChanged: true },
        prompts: { listChanged: true },
        resources: { listChanged: true },
      },
      instructions: namespace?.description ?? undefined,
      cacheHints: {
        "server/discover": LIST_CACHE,
        "tools/list": LIST_CACHE,
        "prompts/list": LIST_CACHE,
        "resources/list": LIST_CACHE,
        "resources/templates/list": LIST_CACHE,
      },
    },
  );

  // The handlers are written with the types of the SDK's previous major
  // version. The messages are the same; this one checks them both ways.
  const answer = <Method extends keyof RequestHandlers["handlers"]>(
    method: Method,
  ) =>
    server.setRequestHandler(method, async (request, ctx) => {
      const { handlers } = await openWorkspace(req, res);
      const handler = handlers[method] as (
        request: unknown,
        extra: {
          signal: AbortSignal;
          sendNotification: (message: ServerNotification) => Promise<void>;
        },
      ) => Promise<never>;
      return handler(request, {
        signal: ctx.mcpReq.signal,
        sendNotification: (message) => ctx.mcpReq.notify(message as never),
      });
    });
  answer("tools/list");
  answer("tools/call");
  answer("prompts/list");
  answer("prompts/get");
  answer("resources/list");
  answer("resources/templates/list");
  answer("resources/read");
  return server;
}

// Streams of changes each caller holds open
const openStreams = new Map<string, number>();

/** Counts a stream of the caller; false when it holds too many. */
function holdStream(owner: string, res: express.Response): boolean {
  const open = openStreams.get(owner) ?? 0;
  if (MAX_SESSIONS_PER_CLIENT > 0 && open >= MAX_SESSIONS_PER_CLIENT) {
    return false;
  }
  openStreams.set(owner, open + 1);
  res.once("close", () => {
    const left = (openStreams.get(owner) ?? 1) - 1;
    if (left > 0) openStreams.set(owner, left);
    else openStreams.delete(owner);
  });
  return true;
}

/** Answers a request of the 2026-07-28 protocol (mount after authentication). */
export async function serveStateless(
  expressReq: express.Request,
  res: express.Response,
): Promise<void> {
  if (res.destroyed) return;
  const req = expressReq as ApiKeyAuthenticatedRequest;
  const method = req.headers["mcp-method"];
  res.on("finish", () => {
    logger.info(
      `${req.method} /mcp on endpoint ${req.endpointName} (stateless, ${typeof method === "string" ? method.slice(0, 64).replace(/[^\w/-]/g, "?") : "no method"}, authentication: ${req.authMethod || "none"}): ${res.statusCode}`,
    );
  });

  // The SDK refuses a header that does not match the method in the body
  if (method === "subscriptions/listen" && !holdStream(ownerOf(req), res)) {
    res.status(429).json({
      error: "too_many_streams",
      message: "Too many open streams for this client.",
    });
    return;
  }

  const handler = createMcpHandler(() => serverFor(req, res), {
    legacy: "reject",
    bus: listChangesOf(req.namespaceUuid),
    onerror: (error) =>
      logger.debug(`Stateless request on ${req.endpointName}:`, error),
    logger,
  });
  try {
    await toNodeHandler(handler)(req, res);
  } catch (error) {
    logger.error("Error in public endpoint /mcp route:", error);
    sendError(res, 500, "Internal server error");
  }
}
