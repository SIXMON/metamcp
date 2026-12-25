import { createHash, randomUUID } from "node:crypto";

import {
  SSEClientTransport,
  SseError,
} from "@modelcontextprotocol/sdk/client/sse.js";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  type AccessPrincipal,
  McpServerErrorStatusEnum,
  McpServerTypeEnum,
} from "@repo/zod-types";
import express from "express";
import { parse as shellParseArgs } from "shell-quote";
import { findActualExecutable } from "spawn-rx";

import logger from "@/utils/logger";

import { mcpServersRepository } from "../../db/repositories";
import { accessService } from "../../lib/access/access.service";
import { canInspect, hasCapability } from "../../lib/access/policy";
import {
  forgetProxySession,
  proxySessionId,
  recordProxySessionOwner,
  requireProxySessionOwner,
} from "../../lib/access/proxy-session-owners";
import { hasLevel } from "../../lib/access/resource-guards";
import { sendError } from "../../lib/errors";
import mcpProxy from "../../lib/mcp-proxy";
import {
  createMetaMcpClient,
  transformDockerUrl,
} from "../../lib/metamcp/client";
import {
  EitherProtocolTransport,
  processOf,
} from "../../lib/metamcp/either-protocol-transport";
import { mcpServerPool } from "../../lib/metamcp/mcp-server-pool";
import {
  describeCrash,
  describeFailure,
  serverHealth,
} from "../../lib/metamcp/server-health";
import { outputOf } from "../../lib/metamcp/server-output";
import {
  convertDbServerToParams,
  getDefaultEnvironment as getSafeInheritedEnvironment,
  resolveEnvVariables,
} from "../../lib/metamcp/utils";
import { guardedFetch } from "../../lib/net/egress-guard";
import { ProcessManagedStdioTransport } from "../../lib/stdio-transport/process-managed-transport";
import { betterAuthMcpMiddleware } from "../../middleware/better-auth-mcp.middleware";

const SSE_HEADERS_PASSTHROUGH = ["authorization"];
const STREAMABLE_HTTP_HEADERS_PASSTHROUGH = [
  "authorization",
  "mcp-session-id",
  "last-event-id",
];

const defaultEnvironment = {
  ...getDefaultEnvironment(),
};

// Cooldown mechanism for failed STDIO commands
const STDIO_COOLDOWN_DURATION = 10000; // 10 seconds
// A process that dies this early did not start properly
const QUICK_FAILURE_THRESHOLD = 5000;
const stdioCommandCooldowns = new Map<string, number>();

/**
 * Identifies an ad-hoc STDIO command. Hashed: arguments and environment often
 * hold credentials, which must not linger in memory (or reach the logs).
 */
const createStdioKey = (
  command: string,
  args: string[],
  env: Record<string, string>,
): string =>
  createHash("sha256")
    .update(JSON.stringify([command, args, Object.entries(env).sort()]))
    .digest("hex");

/** Milliseconds left before a failed command may run again (0 when ready). */
const stdioCooldownLeft = (key: string): number => {
  const cooldownEnd = stdioCommandCooldowns.get(key);
  return cooldownEnd ? Math.max(0, cooldownEnd - Date.now()) : 0;
};

const setStdioCooldown = (key: string) => {
  const now = Date.now();
  for (const [otherKey, cooldownEnd] of stdioCommandCooldowns) {
    if (cooldownEnd <= now) stdioCommandCooldowns.delete(otherKey);
  }
  stdioCommandCooldowns.set(key, now + STDIO_COOLDOWN_DURATION);
};

/** A transport to an MCP server, and what it was opened for. */
interface InspectedServer {
  transport: Transport;
  /** The stored server it connects to; null for an ad-hoc command or URL */
  serverUuid: string | null;
  /** Cooldown key of an ad-hoc STDIO command */
  cooldownKey?: string;
}

/**
 * Records the crash of the process behind an inspector session: against the
 * stored server it belongs to, never one guessed from the command line (any
 * two `npx` servers look alike).
 */
const watchForCrash = ({
  transport,
  serverUuid,
  cooldownKey,
}: InspectedServer) => {
  const serverProcess = processOf(transport);
  if (!serverProcess) return;
  const startedAt = Date.now();
  serverProcess.onprocesscrash = (exitCode, signal) => {
    logger.warn(
      `Inspector: the process of ${serverUuid ? `server ${serverUuid}` : "an ad-hoc command"} crashed (code: ${exitCode}, signal: ${signal})`,
    );
    if (cooldownKey && Date.now() - startedAt < QUICK_FAILURE_THRESHOLD) {
      setStdioCooldown(cooldownKey);
    }
    if (serverUuid) {
      void serverHealth.failed(
        serverUuid,
        describeCrash(exitCode, signal, outputOf(transport)),
      );
      mcpServerPool
        .handleServerCrash(serverUuid, exitCode, signal)
        .catch((error) => {
          logger.error(
            `Error reporting the crash of server ${serverUuid}:`,
            error,
          );
        });
    }
  };
};

/**
 * Learns from an inspector session whether the stored server works: it does
 * once it answered the initialization. Goes after mcpProxy(), whose handlers
 * it wraps.
 */
const watchHealth = ({ transport, serverUuid }: InspectedServer) => {
  if (!serverUuid) return;
  const relay = transport.onmessage;
  transport.onmessage = (message, extra) => {
    if ("result" in message && "protocolVersion" in message.result) {
      void serverHealth.succeeded(serverUuid);
    }
    relay?.(message, extra);
  };
  const send = transport.send.bind(transport);
  transport.send = async (message, options) => {
    try {
      await send(message, options);
    } catch (error) {
      if ("method" in message && message.method === "initialize") {
        void serverHealth.failed(serverUuid, describeFailure(error), { error });
      }
      throw error;
    }
  };
};

// Function to get HTTP headers.
// Supports only "SSE" and "STREAMABLE_HTTP" transport types.
const getHttpHeaders = (
  req: express.Request,
  transportType: string,
): Record<string, string> => {
  const headers: Record<string, string> = {
    Accept:
      transportType === McpServerTypeEnum.enum.SSE
        ? "text/event-stream"
        : "text/event-stream, application/json",
  };
  const defaultHeaders =
    transportType === McpServerTypeEnum.enum.SSE
      ? SSE_HEADERS_PASSTHROUGH
      : STREAMABLE_HTTP_HEADERS_PASSTHROUGH;

  for (const key of defaultHeaders) {
    if (req.headers[key] === undefined) {
      continue;
    }

    const value = req.headers[key];
    headers[key] = Array.isArray(value) ? value[value.length - 1] : value;
  }

  // If the header "x-custom-auth-header" is present, use its value as the custom header name.
  if (req.headers["x-custom-auth-header"] !== undefined) {
    const customHeaderName = req.headers["x-custom-auth-header"] as string;
    const lowerCaseHeaderName = customHeaderName.toLowerCase();
    if (req.headers[lowerCaseHeaderName] !== undefined) {
      const value = req.headers[lowerCaseHeaderName];
      headers[customHeaderName] = value as string;
    }
  }
  return headers;
};

const serverRouter = express.Router();

// Apply better auth middleware to all MCP proxy routes
serverRouter.use(betterAuthMcpMiddleware);
// Inspector sessions can only be driven by the user who opened them
serverRouter.use(requireProxySessionOwner);

/** Access denials surfaced to the inspector with a proper HTTP status. */
class InspectorAccessError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function getPrincipal(req: express.Request): AccessPrincipal {
  const principal = (req as express.Request & { principal?: AccessPrincipal })
    .principal;
  if (!principal) {
    throw new InspectorAccessError(401, "Authentication required");
  }
  return principal;
}

const INSPECTOR_DENIED =
  "Access denied: your role does not allow using the MCP inspector.";

/**
 * What a user needs to open an ad-hoc connection (a command or URL they
 * typed): the inspector, and the right to create such a server anyway.
 */
function adHocDenial(
  principal: AccessPrincipal,
  isStdio: boolean,
): string | undefined {
  if (!hasCapability(principal, "inspector.use")) {
    return INSPECTOR_DENIED;
  }
  if (isStdio && !hasCapability(principal, "mcp_servers.create_stdio")) {
    return "Access denied: running ad-hoc STDIO commands requires the STDIO servers permission.";
  }
  if (!isStdio && !hasCapability(principal, "mcp_servers.create")) {
    return "Access denied: connecting to arbitrary MCP servers requires the permission to add MCP servers.";
  }
  return undefined;
}

/**
 * Inspector sessions live for hours: every request on one checks again that
 * its user may still use the server, which a revoked share or role ends.
 */
const requireInspectedServerAccess: express.RequestHandler = async (
  req,
  res,
  next,
) => {
  const sessionId = proxySessionId(req);
  const inspected = sessionId ? inspectedServers.get(sessionId) : undefined;
  if (!sessionId || !inspected) {
    next();
    return;
  }
  try {
    const principal = getPrincipal(req);
    let allowed: boolean;
    if (inspected.serverUuid) {
      const server = await mcpServersRepository.findByUuid(
        inspected.serverUuid,
      );
      const access = server
        ? await accessService.resolveAccessOne(principal, "mcp_server", server)
        : null;
      allowed = access !== null && canInspect(principal, access);
    } else {
      allowed = !adHocDenial(
        principal,
        processOf(inspected.transport) !== undefined,
      );
    }
    if (allowed) {
      next();
      return;
    }
    await cleanupSession(sessionId);
    res.status(404).end("Session not found");
  } catch (error) {
    logger.error("Error checking the access of an inspector session:", error);
    sendError(res, 500, "Internal server error");
  }
};
serverRouter.use(requireInspectedServerAccess);

/**
 * Connects to a stored MCP server using its configuration from the database
 * (command, env, URL, headers, bearer / OAuth tokens), never values sent by
 * the browser. Users with "use" access can inspect a server without ever
 * seeing its secrets.
 */
async function createTransportForStoredServer(
  req: express.Request,
  principal: AccessPrincipal,
  mcpServerUuid: string,
): Promise<InspectedServer> {
  const server = await mcpServersRepository.findByUuid(mcpServerUuid);
  const access = server
    ? await accessService.resolveAccessOne(principal, "mcp_server", server)
    : null;
  if (!server || !access) {
    throw new InspectorAccessError(404, "MCP server not found");
  }
  // People who can edit a server can always test it (tools, OAuth setup);
  // calling the tools of a server that is only shared for use from the web
  // UI (outside audited endpoints) requires the inspector permission.
  if (!canInspect(principal, access)) {
    throw new InspectorAccessError(403, INSPECTOR_DENIED);
  }
  if (server.error_status === McpServerErrorStatusEnum.enum.ERROR) {
    throw new Error(
      "MetaMCP stopped starting this server after too many failures. Fix it, then retry from its page.",
    );
  }

  const params = await convertDbServerToParams(server);
  if (!params) {
    throw new Error("Invalid MCP server configuration");
  }

  // Editors running an OAuth flow from the inspector present the fresh
  // upstream token themselves; everyone else uses the stored credentials.
  const clientAuthorization = req.headers.authorization;
  if (
    clientAuthorization &&
    hasLevel(access, "edit") &&
    params.type !== McpServerTypeEnum.enum.STDIO
  ) {
    params.oauth_tokens = null;
    params.bearerToken = null;
    params.headers = {
      ...(params.headers || {}),
      Authorization: clientAuthorization,
    };
  }

  const { transport } = createMetaMcpClient(params);
  if (!transport) {
    throw new Error("Unsupported MCP server type");
  }
  // Server output often echoes its configuration (tokens, connection
  // strings): only people who can edit the server may read it.
  if (!hasLevel(access, "edit")) {
    stderrHiddenTransports.add(transport);
  }
  try {
    await transport.start();
  } catch (error) {
    void serverHealth.failed(
      server.uuid,
      describeFailure(error, outputOf(transport)),
      { error },
    );
    throw error;
  }
  return { transport, serverUuid: server.uuid };
}

/** Transports whose stderr is not relayed to the inspector (see above). */
const stderrHiddenTransports = new WeakSet<Transport>();

const webAppTransports: Map<string, Transport> = new Map<string, Transport>(); // Web app transports by web app sessionId
const inspectedServers = new Map<string, InspectedServer>(); // Inspected servers by web app sessionId

// Session cleanup function
const cleanupSession = async (sessionId: string) => {
  logger.info(`Cleaning up proxy session ${sessionId}`);

  // Clean up web app transport
  const webAppTransport = webAppTransports.get(sessionId);
  if (webAppTransport) {
    try {
      await webAppTransport.close();
    } catch (error) {
      logger.error(
        `Error closing web app transport for session ${sessionId}:`,
        error,
      );
    }
    webAppTransports.delete(sessionId);
  }
  forgetProxySession(sessionId);

  // Clean up server transport
  const serverTransport = inspectedServers.get(sessionId)?.transport;
  if (serverTransport) {
    try {
      await serverTransport.close();
    } catch (error) {
      logger.error(
        `Error closing server transport for session ${sessionId}:`,
        error,
      );
    }
    inspectedServers.delete(sessionId);
  }

  logger.info(`Session ${sessionId} cleanup completed`);
};

const createTransport = async (
  req: express.Request,
): Promise<InspectedServer> => {
  const query = req.query;
  const principal = getPrincipal(req);

  const transportType = query.transportType as string;

  // Stored server: resolve everything server-side, with an access check.
  if (typeof query.mcpServerUuid === "string" && query.mcpServerUuid) {
    return await createTransportForStoredServer(
      req,
      principal,
      query.mcpServerUuid,
    );
  }

  // Ad-hoc connection (command / URL typed by the user): only for people who
  // may use the inspector and create such a server anyway.
  const denial = adHocDenial(
    principal,
    transportType === McpServerTypeEnum.enum.STDIO,
  );
  if (denial) {
    throw new InspectorAccessError(403, denial);
  }

  if (transportType === McpServerTypeEnum.enum.STDIO) {
    const command = query.command as string;
    const origArgs = shellParseArgs(query.args as string) as string[];
    const queryEnv = query.env ? JSON.parse(query.env as string) : {};

    // Resolve environment variable placeholders
    const resolvedQueryEnv = resolveEnvVariables(queryEnv);

    // Same inheritance as stored STDIO servers: a safe allow-list, never the
    // backend's own environment (DATABASE_URL, BETTER_AUTH_SECRET, ...).
    const env = {
      ...defaultEnvironment,
      ...getSafeInheritedEnvironment(),
      ...resolvedQueryEnv,
    };

    const { cmd, args } = findActualExecutable(command, origArgs);

    const cooldownKey = createStdioKey(cmd, args, env);
    const cooldownLeft = stdioCooldownLeft(cooldownKey);
    if (cooldownLeft > 0) {
      throw new Error(
        `Command "${cmd}" is in cooldown. Please wait ${Math.ceil(cooldownLeft / 1000)} seconds before retrying.`,
      );
    }

    logger.info(`STDIO transport: command=${cmd} (${args.length} argument(s))`);

    const transport = EitherProtocolTransport.stdio(
      new ProcessManagedStdioTransport({
        owner: `inspector:${principal.userId}`,
        command: cmd,
        args,
        env,
        stderr: "pipe",
      }),
    );

    try {
      await transport.start();
      return { transport, serverUuid: null, cooldownKey };
    } catch (error) {
      // If the transport fails to start, put it in cooldown
      setStdioCooldown(cooldownKey);
      logger.info(
        `STDIO command failed, setting cooldown: ${cmd} (${args.length} argument(s))`,
      );
      throw error;
    }
  } else if (transportType === McpServerTypeEnum.enum.SSE) {
    const url = transformDockerUrl(query.url as string);

    // Ad-hoc connection: only the caller's own headers are sent. Stored
    // servers (and their credentials) are reached through mcpServerUuid,
    // after an access check; they used to be looked up by URL here, which
    // lent another user's stored headers to anyone typing the same URL.
    const headers = getHttpHeaders(req, transportType);

    logger.info(
      `SSE transport: ${new URL(url).origin} (${Object.keys(headers).length} header(s))`,
    );

    const transport = new SSEClientTransport(new URL(url), {
      fetch: guardedFetch,
      eventSourceInit: {
        fetch: (url, init) => guardedFetch(url, { ...init, headers }),
      },
      requestInit: {
        headers,
      },
    });
    await transport.start();
    return { transport, serverUuid: null };
  } else if (transportType === McpServerTypeEnum.enum.STREAMABLE_HTTP) {
    const url = transformDockerUrl(query.url as string);

    // Ad-hoc connection: only the caller's own headers (see the SSE branch)
    const headers = getHttpHeaders(req, transportType);

    const transport = EitherProtocolTransport.http(new URL(url), {
      fetch: guardedFetch,
      requestInit: {
        headers,
      },
    });
    await transport.start();
    return { transport, serverUuid: null };
  } else {
    logger.error(`Invalid transport type: ${transportType}`);
    throw new Error("Invalid transport type specified");
  }
};

serverRouter.get("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"] as string;
  // logger.info(`Received GET message for sessionId ${sessionId}`);
  try {
    const transport = webAppTransports.get(
      sessionId,
    ) as StreamableHTTPServerTransport;
    if (!transport) {
      res.status(404).end("Session not found");
      return;
    } else {
      await transport.handleRequest(req, res);
    }
  } catch (error) {
    logger.error("Error in /mcp route:", error);
    sendError(res, 500, "Internal server error");
  }
});

serverRouter.post("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  if (!sessionId) {
    try {
      logger.info("New StreamableHttp connection request");
      let inspected: InspectedServer;
      try {
        inspected = await createTransport(req);
      } catch (error) {
        if (error instanceof InspectorAccessError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        if (error instanceof SseError && error.code === 401) {
          logger.error(
            "Received 401 Unauthorized from MCP server:",
            error.message,
          );
          sendError(res, 401, "The MCP server refused the credentials");
          return;
        }

        throw error;
      }

      logger.info("Created StreamableHttp server transport");

      const serverTransport = inspected.transport;
      watchForCrash(inspected);

      // Generate session ID upfront for better tracking
      const newSessionId = randomUUID();

      const webAppTransport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => newSessionId,
        onsessioninitialized: (sessionId) => {
          webAppTransports.set(sessionId, webAppTransport);
          recordProxySessionOwner(sessionId, getPrincipal(req).userId, () =>
            cleanupSession(sessionId),
          );
          inspectedServers.set(sessionId, inspected);
          logger.info("Client <-> Proxy  sessionId: " + sessionId);
        },
      });
      logger.info("Created StreamableHttp client transport");

      await webAppTransport.start();

      // Set up proxy connection with error handling
      try {
        mcpProxy({
          transportToClient: webAppTransport,
          transportToServer: serverTransport,
          onCleanup: async () => {
            await cleanupSession(newSessionId);
          },
        });
        watchHealth(inspected);
      } catch (error) {
        logger.error(
          `Error setting up proxy for session ${newSessionId}:`,
          error,
        );
        await cleanupSession(newSessionId);
        throw error;
      }

      // Handle the actual request - don't pass req.body since it wasn't parsed
      await (webAppTransport as StreamableHTTPServerTransport).handleRequest(
        req,
        res,
      );
    } catch (error) {
      logger.error("Error in /mcp POST route:", error);
      sendError(res, 500, "Internal server error");
    }
  } else {
    // logger.info(`Received POST message for sessionId ${sessionId}`);
    try {
      const transport = webAppTransports.get(
        sessionId,
      ) as StreamableHTTPServerTransport;
      if (!transport) {
        res.status(404).end("Session not found");
      } else {
        await (transport as StreamableHTTPServerTransport).handleRequest(
          req,
          res,
        );
      }
    } catch (error) {
      logger.error("Error in /mcp route:", error);
      sendError(res, 500, "Internal server error");
    }
  }
});

serverRouter.delete("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  logger.info(`Closing the inspector session ${sessionId}`);

  if (sessionId) {
    try {
      const serverTransport = inspectedServers.get(sessionId)
        ?.transport as EitherProtocolTransport;
      if (!serverTransport) {
        res.status(404).end("Session not found");
        return;
      }

      // Terminate the session and clean up
      try {
        await serverTransport.terminateSession();
      } catch (error) {
        logger.warn(`Warning: Error terminating session ${sessionId}:`, error);
        // Continue with cleanup even if termination fails
      }

      await cleanupSession(sessionId);
      logger.info(
        `Session ${sessionId} terminated and cleaned up successfully`,
      );
      res.status(200).end();
    } catch (error) {
      logger.error("Error in /mcp DELETE route:", error);
      sendError(res, 500, "Internal server error");
    }
  } else {
    res.status(400).end("Missing sessionId");
  }
});

serverRouter.get("/stdio", async (req, res) => {
  try {
    logger.info("New STDIO connection request");
    let inspected: InspectedServer;
    try {
      inspected = await createTransport(req);
      logger.info("Created server transport");
    } catch (error) {
      if (error instanceof InspectorAccessError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      if (error instanceof SseError && error.code === 401) {
        logger.error(
          "Received 401 Unauthorized from MCP server. Authentication failure.",
        );
        sendError(res, 401, "The MCP server refused the credentials");
        return;
      }

      throw error;
    }

    const serverTransport = inspected.transport;
    watchForCrash(inspected);

    const webAppTransport = new SSEServerTransport(
      "/mcp-proxy/server/message",
      res,
    );
    logger.info("Created client transport");

    webAppTransports.set(webAppTransport.sessionId, webAppTransport);
    inspectedServers.set(webAppTransport.sessionId, inspected);
    recordProxySessionOwner(
      webAppTransport.sessionId,
      getPrincipal(req).userId,
      () => cleanupSession(webAppTransport.sessionId),
    );

    // Handle cleanup when connection closes
    const handleConnectionClose = () => {
      logger.info(`Connection closed for session ${webAppTransport.sessionId}`);
      cleanupSession(webAppTransport.sessionId);
    };

    // Handle various connection termination scenarios
    res.on("close", handleConnectionClose);
    res.on("finish", handleConnectionClose);
    res.on("error", (error) => {
      logger.error(
        `Response error for SSE session ${webAppTransport.sessionId}:`,
        error,
      );
      handleConnectionClose();
    });

    await webAppTransport.start();

    const stderr = processOf(serverTransport)?.stderr;

    if (stderr) {
      stderr.on("data", (chunk: Buffer) => {
        const errorContent = chunk.toString();
        // Check for common startup errors that should trigger cooldown
        if (
          errorContent.includes("ENOENT") ||
          errorContent.includes("no such file or directory")
        ) {
          if (inspected.cooldownKey) {
            setStdioCooldown(inspected.cooldownKey);
          }
        }

        if (stderrHiddenTransports.has(serverTransport)) {
          return;
        }
        webAppTransport
          .send({
            jsonrpc: "2.0",
            method: "notifications/stderr",
            params: {
              content: errorContent,
            },
          })
          .catch((error) => {
            // Ignore "Not connected" errors as they're expected when connections close
            if (error?.message && !error.message.includes("Not connected")) {
              logger.error("Error sending stderr notification:", error);
            }
          });
      });
    }

    mcpProxy({
      transportToClient: webAppTransport,
      transportToServer: serverTransport,
      onCleanup: async () => {
        await cleanupSession(webAppTransport.sessionId);
      },
    });
    watchHealth(inspected);
  } catch (error) {
    logger.error("Error in /stdio route:", error);
    sendError(res, 500, "Internal server error");
  }
});

serverRouter.get("/sse", async (req, res) => {
  try {
    logger.info(
      "New SSE connection request. NOTE: The sse transport is deprecated and has been replaced by StreamableHttp",
    );
    let inspected: InspectedServer | undefined;
    try {
      inspected = await createTransport(req);
    } catch (error) {
      if (error instanceof InspectorAccessError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      if (error instanceof SseError && error.code === 401) {
        logger.error(
          "Received 401 Unauthorized from MCP server. Authentication failure.",
        );
        sendError(res, 401, "The MCP server refused the credentials");
        return;
      } else if (error instanceof SseError && error.code === 404) {
        logger.error(
          "Received 404 not found from MCP server. Does the MCP server support SSE?",
        );
        sendError(
          res,
          404,
          "No MCP server answered at this address (does it support SSE?)",
        );
        return;
      } else if (JSON.stringify(error).includes("ECONNREFUSED")) {
        logger.error("Connection refused. Is the MCP server running?");
        sendError(
          res,
          502,
          "The MCP server refused the connection: is it running?",
        );
        return;
      } else {
        throw error;
      }
    }

    if (inspected) {
      const serverTransport = inspected.transport;
      watchForCrash(inspected);
      const webAppTransport = new SSEServerTransport(
        "/mcp-proxy/server/message",
        res,
      );
      webAppTransports.set(webAppTransport.sessionId, webAppTransport);
      recordProxySessionOwner(
        webAppTransport.sessionId,
        getPrincipal(req).userId,
        () => cleanupSession(webAppTransport.sessionId),
      );
      logger.info("Created client transport");
      inspectedServers.set(webAppTransport.sessionId, inspected);
      logger.info("Created server transport");

      // Handle cleanup when connection closes
      const handleConnectionClose = () => {
        logger.info(
          `Connection closed for session ${webAppTransport.sessionId}`,
        );
        cleanupSession(webAppTransport.sessionId);
      };

      // Handle various connection termination scenarios
      res.on("close", handleConnectionClose);
      res.on("finish", handleConnectionClose);
      res.on("error", (error) => {
        logger.error(
          `Response error for STDIO session ${webAppTransport.sessionId}:`,
          error,
        );
        handleConnectionClose();
      });

      await webAppTransport.start();

      mcpProxy({
        transportToClient: webAppTransport,
        transportToServer: serverTransport,
        onCleanup: async () => {
          await cleanupSession(webAppTransport.sessionId);
        },
      });
      watchHealth(inspected);
    }
  } catch (error) {
    logger.error("Error in /sse route:", error);
    sendError(res, 500, "Internal server error");
  }
});

serverRouter.post("/message", async (req, res) => {
  try {
    const sessionId = req.query.sessionId;
    // logger.info(`Received POST message for sessionId ${sessionId}`);

    const transport = webAppTransports.get(
      sessionId as string,
    ) as SSEServerTransport;
    if (!transport) {
      res.status(404).end("Session not found");
      return;
    }
    await transport.handlePostMessage(req, res);
  } catch (error) {
    logger.error("Error in /message route:", error);
    sendError(res, 500, "Internal server error");
  }
});

serverRouter.get("/health", (req, res) => {
  res.json({
    status: "ok",
  });
});

export default serverRouter;
