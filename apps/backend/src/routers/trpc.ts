import { createAppRouter } from "@repo/trpc";
import * as trpcExpress from "@trpc/server/adapters/express";
import cors from "cors";
import express from "express";
import helmet from "helmet";

import { createContext } from "../trpc";
import { accessImplementations } from "../trpc/access.impl";
import { accountImplementations } from "../trpc/account.impl";
import { adminImplementations } from "../trpc/admin.impl";
import { apiKeysImplementations } from "../trpc/api-keys.impl";
import { attentionImplementations } from "../trpc/attention.impl";
import { configImplementations } from "../trpc/config.impl";
import { endpointsImplementations } from "../trpc/endpoints.impl";
import { logsImplementations } from "../trpc/logs.impl";
import { mcpRequestAuditLogsImplementations } from "../trpc/mcp-request-audit-logs.impl";
import { mcpServersImplementations } from "../trpc/mcp-servers.impl";
import { mcpUpdatesImplementations } from "../trpc/mcp-updates.impl";
import { namespacesImplementations } from "../trpc/namespaces.impl";
import { oauthImplementations } from "../trpc/oauth.impl";
import { oauthConsentImplementations } from "../trpc/oauth-consent.impl";
import { serverTemplatesImplementations } from "../trpc/server-templates.impl";
import { sharesImplementations } from "../trpc/shares.impl";
import { toolsImplementations } from "../trpc/tools.impl";

// Create the app router with implementations
const appRouter = createAppRouter({
  frontend: {
    mcpServers: mcpServersImplementations,
    mcpUpdates: mcpUpdatesImplementations,
    serverTemplates: serverTemplatesImplementations,
    namespaces: namespacesImplementations,
    endpoints: endpointsImplementations,
    oauth: oauthImplementations,
    tools: toolsImplementations,
    apiKeys: apiKeysImplementations,
    config: configImplementations,
    logs: logsImplementations,
    mcpRequestAuditLogs: mcpRequestAuditLogsImplementations,
    access: accessImplementations,
    admin: adminImplementations,
    shares: sharesImplementations,
    oauthConsent: oauthConsentImplementations,
    attention: attentionImplementations,
    account: accountImplementations,
  },
});

// Export the router type for client usage
export type AppRouter = typeof appRouter;

// Create Express router
const trpcRouter = express.Router();

// Apply security middleware for frontend communication
trpcRouter.use(helmet());
trpcRouter.use(
  cors({
    origin: process.env.APP_URL,
    credentials: true,
  }),
);

// Better-auth integration now handled in tRPC context

// Mount tRPC handler
trpcRouter.use(
  "/frontend",
  trpcExpress.createExpressMiddleware({
    router: appRouter,
    createContext,
  }),
);

export default trpcRouter;
