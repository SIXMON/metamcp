import type {
  DatabaseMcpServer,
  ServerParameters,
  TestMcpServerResponse,
} from "@repo/zod-types";

import { type Trial, TrialError, tryServer } from "../mcp-updates/trial";
import { tryRefreshUpstreamTokens } from "../oauth-upstream/refresh-on-401";
import { serverRequiresForwardedHeaders } from "./header-forwarding";
import { serverErrorTracker } from "./server-error-tracker";
import { serverHealth } from "./server-health";
import { syncServerTools } from "./tool-sync";
import { convertDbServerToParams } from "./utils";

/** An expired token is renewed, as for the connections of clients. */
async function tryWithFreshToken(params: ServerParameters): Promise<Trial> {
  try {
    return await tryServer(params);
  } catch (error) {
    if (
      !(error instanceof TrialError && error.authRequired) ||
      !params.oauth_tokens?.refresh_token
    ) {
      throw error;
    }
    const { status, tokens } = await tryRefreshUpstreamTokens(params);
    if (status !== "refreshed" || !tokens) throw error;
    return await tryServer({
      ...params,
      oauth_tokens: {
        ...params.oauth_tokens,
        access_token: tokens.access_token,
        token_type: tokens.token_type,
      },
    });
  }
}

/** Connects to a server on a connection of its own, and lists its tools. */
export async function testServer(
  server: DatabaseMcpServer,
): Promise<TestMcpServerResponse> {
  const params = await convertDbServerToParams(server);
  if (!params) {
    return { success: false, message: "Invalid MCP server configuration" };
  }
  try {
    const { serverInfo, tools } = await tryWithFreshToken(params);
    await serverErrorTracker.resetServerErrorState(server.uuid);
    await serverHealth.succeeded(server.uuid);
    await syncServerTools(params, tools);
    return {
      success: true,
      serverVersion: serverInfo
        ? `${serverInfo.name} ${serverInfo.version}`
        : undefined,
      tools: tools.map(({ name, description }) => ({
        name,
        description: description ?? null,
      })),
    };
  } catch (error) {
    if (!(error instanceof TrialError)) throw error;
    // One that gets the credentials of the client may only miss those
    if (!serverRequiresForwardedHeaders(params)) {
      await serverHealth.failed(server.uuid, error.message, {
        authRequired: error.authRequired,
      });
    }
    return {
      success: false,
      message: error.message,
      authRequired: error.authRequired,
    };
  }
}
