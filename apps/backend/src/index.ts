import express from "express";

import { activityLogsRepository } from "./db/repositories/activity-logs.repo";
import { mcpRequestAuditLogsRepository } from "./db/repositories/mcp-request-audit-logs.repo";
import { mcpServersRepository } from "./db/repositories/mcp-servers.repo";
import { startAlerts } from "./lib/attention/alerts.service";
import { startLogRetention } from "./lib/log-retention";
import { startUpdateScheduler } from "./lib/mcp-updates/scheduler";
import {
  requestContextMiddleware,
  trustProxySetting,
} from "./lib/request-context";
import { secretsService } from "./lib/secrets/secrets.service";
import { initializeIdleServers, initializeOnStartup } from "./lib/startup";
import { assertSecureConfiguration } from "./lib/startup-checks";
import {
  forgetDeletedServers,
  reportProcessIsolation,
} from "./lib/stdio-transport/process-isolation";
import { httpRateLimit } from "./middleware/rate-limits.middleware";
import authRouter from "./routers/auth";
import healthRouter from "./routers/health";
import mcpProxyRouter from "./routers/mcp-proxy";
import metricsRouter from "./routers/metrics";
import oauthRouter from "./routers/oauth";
import publicEndpointsRouter from "./routers/public-metamcp";
import trpcRouter from "./routers/trpc";
import logger from "./utils/logger";

const app = express();

// Which proxies may report the client address (X-Forwarded-For) and the
// public protocol / host: rate limiting and the activity log rely on it.
app.set("trust proxy", trustProxySetting(process.env.TRUST_PROXY));
app.disable("x-powered-by");

// Client address / user agent for the activity log
app.use(requestContextMiddleware);

// A ceiling per client address on every route (HTTP_RATE_LIMIT_PER_MINUTE)
app.use(httpRateLimit);

// Global JSON middleware for non-proxy routes. Bodies are parsed before any
// authentication, so the limit stays small: 5 MB for the web app's API
// (tool definitions, bulk imports), 1 MB elsewhere (auth, OAuth).
const trpcJson = express.json({ limit: "5mb" });
const defaultJson = express.json({ limit: "1mb" });
app.use((req, res, next) => {
  if (req.path.startsWith("/mcp-proxy/") || req.path.startsWith("/metamcp/")) {
    // Skip JSON parsing for all MCP proxy routes and public endpoints to allow raw stream access
    next();
  } else if (req.path.startsWith("/trpc/")) {
    trpcJson(req, res, next);
  } else {
    defaultJson(req, res, next);
  }
});

// Mount the probes of orchestrators (/health)
app.use(healthRouter);

// Mount the metrics for Prometheus (/metrics)
app.use(metricsRouter);

// Mount OAuth metadata endpoints at root level for .well-known discovery
app.use(oauthRouter);

// Mount better-auth routes (/api/auth)
app.use(authRouter);

// Mount public endpoints routes (must be before JSON middleware to handle raw streams)
app.use("/metamcp", publicEndpointsRouter);

// Mount MCP proxy routes
app.use("/mcp-proxy", mcpProxyRouter);

// Mount tRPC routes
app.use("/trpc", trpcRouter);

async function start(): Promise<void> {
  // Placeholder secrets from the example configuration: refuse production
  assertSecureConfiguration();
  reportProcessIsolation();

  // Encryption keys must be loaded before anything reads or writes secrets.
  // Without them stored credentials are unusable, so refuse to start.
  try {
    await secretsService.initialize();
  } catch (error) {
    console.error(
      "❌ Cannot load the keys protecting stored secrets:",
      error instanceof Error ? error.message : error,
    );
    // eslint-disable-next-line no-process-exit -- intentional: serving without decryption keys would break every stored credential
    process.exit(1);
  }

  // Startup initialization (must run after DB is reachable/migrations are applied, and before listening)
  await initializeOnStartup();

  // Before any server starts
  try {
    const servers = await mcpServersRepository.findAll();
    await forgetDeletedServers(servers.map(({ uuid }) => uuid));
  } catch (error) {
    console.error("❌ Could not clean up after deleted MCP servers:", error);
  }

  startLogRetention([
    {
      label: "Activity log",
      variable: "ACTIVITY_LOG_RETENTION_DAYS",
      deleteOlderThan: (cutoff) =>
        activityLogsRepository.deleteOlderThan(cutoff),
    },
    {
      label: "Audit logs",
      variable: "AUDIT_LOG_RETENTION_DAYS",
      deleteOlderThan: (cutoff) =>
        mcpRequestAuditLogsRepository.deleteOlderThan(cutoff),
    },
  ]);

  // Versions of MCP servers: checks and automatic updates
  startUpdateScheduler();

  // Mails and webhooks about what needs someone's attention
  startAlerts();

  app.listen(12009, async (error?: Error) => {
    // Express 5 reports listen failures (port in use...) here
    if (error) {
      console.error("❌ Cannot listen on port 12009:", error.message);
      // eslint-disable-next-line no-process-exit -- intentional: a backend that does not listen must not keep running
      process.exit(1);
    }
    console.log(`Server is running on port 12009`);
    console.log(`Auth routes available at: http://localhost:12009/api/auth`);
    console.log(
      `Public MetaMCP endpoints available at: http://localhost:12009/metamcp`,
    );
    console.log(
      `MCP Proxy routes available at: http://localhost:12009/mcp-proxy`,
    );
    console.log(`tRPC routes available at: http://localhost:12009/trpc`);

    // Wait a moment for the server to be fully ready to handle incoming connections,
    // then initialize idle servers (prevents connection errors when MCP servers connect back)
    console.log(
      "Waiting for server to be fully ready before initializing idle servers...",
    );
    await new Promise((resolve) => setTimeout(resolve, 3000)).then(
      initializeIdleServers,
    );
  });
}

start().catch((err) => {
  // Recoverable problems are handled (and logged) inside start(); what gets
  // here (e.g. BOOTSTRAP_FAIL_HARD) must stop the process instead of leaving
  // it running without listening.
  console.error("❌ Fatal startup error:", err);
  // eslint-disable-next-line no-process-exit -- intentional: fail fast so the orchestrator restarts or reports the service
  process.exit(1);
});

// Graceful shutdown: clean up MCP server pools on SIGTERM/SIGINT
// Prevents orphaned STDIO child processes when backend restarts
const gracefulShutdown = async (signal: string) => {
  console.log(`${signal} received, cleaning up MCP server pools...`);
  try {
    const { mcpServerPool } = await import("./lib/metamcp");
    const { metaMcpServerPool } =
      await import("./lib/metamcp/metamcp-server-pool");
    await Promise.allSettled([
      mcpServerPool.cleanupAll(),
      metaMcpServerPool.cleanupAll(),
    ]);
    console.log("MCP server pools cleaned up successfully");
  } catch (error) {
    console.error("Error during graceful shutdown:", error);
  }
  // eslint-disable-next-line no-process-exit -- intentional: terminate the process after async cleanup in the shutdown signal handler
  process.exit(0);
};

// Node.js stops on an unhandled rejection by default: one upstream server
// failing at the wrong time would end the sessions of every client.
process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled promise rejection:", reason);
});

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
