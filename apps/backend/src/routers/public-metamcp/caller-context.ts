import type { ApiKeyAuthenticatedRequest } from "@/middleware/api-key-oauth.middleware";

import type { MetaMCPHandlerContext } from "../../lib/metamcp/metamcp-middleware/functional-middleware";
import { nonNegativeIntFromEnv } from "../../lib/session-lifetime-manager";

// Streamable HTTP sessions outlive the requests that use them, and most MCP
// clients never send DELETE when they exit: without an idle timeout and a
// per-client cap, abandoned sessions (and their MetaMCP server instances)
// would pile up for the life of the process.
export const SESSION_IDLE_TIMEOUT_MS = nonNegativeIntFromEnv(
  process.env.SESSION_IDLE_TIMEOUT,
  24 * 60 * 60 * 1000,
);
export const MAX_SESSIONS_PER_CLIENT = nonNegativeIntFromEnv(
  process.env.MAX_SESSIONS_PER_CLIENT,
  100,
);

/** Endpoint and credentials of a request, for the audit log. */
export function callerContext(
  req: ApiKeyAuthenticatedRequest,
): Pick<MetaMCPHandlerContext, "endpointName" | "auth"> {
  return {
    endpointName: req.endpointName,
    auth: {
      method: req.authMethod || "none",
      apiKeyUuid: req.apiKeyUuid,
      apiKeyUserId: req.apiKeyUserId,
      oauthUserId: req.oauthUserId,
    },
  };
}
