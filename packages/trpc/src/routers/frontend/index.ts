import { createAccessRouter } from "./access";
import { createAccountRouter } from "./account";
import { createAdminRouter } from "./admin";
import { createApiKeysRouter } from "./api-keys";
import { createAttentionRouter } from "./attention";
import { createConfigRouter } from "./config";
import { createEndpointsRouter } from "./endpoints";
import { createLogsRouter } from "./logs";
import { createMcpRequestAuditLogsRouter } from "./mcp-request-audit-logs";
import { createMcpServersRouter } from "./mcp-servers";
import { createMcpUpdatesRouter } from "./mcp-updates";
import { createNamespacesRouter } from "./namespaces";
import { createOAuthRouter } from "./oauth";
import { createOAuthConsentRouter } from "./oauth-consent";
import { createServerTemplatesRouter } from "./server-templates";
import { createSharesRouter } from "./shares";
import { createToolsRouter } from "./tools";

export { createMcpServersRouter };
export { createMcpUpdatesRouter };
export { createNamespacesRouter };
export { createEndpointsRouter };
export { createOAuthRouter };
export { createToolsRouter };
export { createApiKeysRouter };
export { createConfigRouter };
export { createMcpRequestAuditLogsRouter };
export { createAccessRouter };
export { createAdminRouter };
export { createServerTemplatesRouter };
export { createSharesRouter };
export { createOAuthConsentRouter };
export { createAttentionRouter };
export { createAccountRouter };

export const createFrontendRouter = (implementations: {
  mcpServers: Parameters<typeof createMcpServersRouter>[0];
  mcpUpdates: Parameters<typeof createMcpUpdatesRouter>[0];
  serverTemplates: Parameters<typeof createServerTemplatesRouter>[0];
  namespaces: Parameters<typeof createNamespacesRouter>[0];
  endpoints: Parameters<typeof createEndpointsRouter>[0];
  oauth: Parameters<typeof createOAuthRouter>[0];
  tools: Parameters<typeof createToolsRouter>[0];
  apiKeys: Parameters<typeof createApiKeysRouter>[0];
  config: Parameters<typeof createConfigRouter>[0];
  logs: Parameters<typeof createLogsRouter>[0];
  mcpRequestAuditLogs: Parameters<typeof createMcpRequestAuditLogsRouter>[0];
  access: Parameters<typeof createAccessRouter>[0];
  admin: Parameters<typeof createAdminRouter>[0];
  shares: Parameters<typeof createSharesRouter>[0];
  oauthConsent: Parameters<typeof createOAuthConsentRouter>[0];
  attention: Parameters<typeof createAttentionRouter>[0];
  account: Parameters<typeof createAccountRouter>[0];
}) => {
  return {
    mcpServers: createMcpServersRouter(implementations.mcpServers),
    mcpUpdates: createMcpUpdatesRouter(implementations.mcpUpdates),
    serverTemplates: createServerTemplatesRouter(
      implementations.serverTemplates,
    ),
    namespaces: createNamespacesRouter(implementations.namespaces),
    endpoints: createEndpointsRouter(implementations.endpoints),
    oauth: createOAuthRouter(implementations.oauth),
    tools: createToolsRouter(implementations.tools),
    apiKeys: createApiKeysRouter(implementations.apiKeys),
    config: createConfigRouter(implementations.config),
    logs: createLogsRouter(implementations.logs),
    mcpRequestAuditLogs: createMcpRequestAuditLogsRouter(
      implementations.mcpRequestAuditLogs,
    ),
    access: createAccessRouter(implementations.access),
    admin: createAdminRouter(implementations.admin),
    shares: createSharesRouter(implementations.shares),
    oauthConsent: createOAuthConsentRouter(implementations.oauthConsent),
    attention: createAttentionRouter(implementations.attention),
    account: createAccountRouter(implementations.account),
  };
};
