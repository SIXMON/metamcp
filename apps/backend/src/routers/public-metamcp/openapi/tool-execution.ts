import { CallToolRequest } from "@modelcontextprotocol/sdk/types.js";
import express from "express";

import logger from "@/utils/logger";

import { publicErrorMessage } from "../../../lib/errors";
import { mcpServerPool } from "../../../lib/metamcp/mcp-server-pool";
import { ACCESS_DENIED_META } from "../../../lib/metamcp/metamcp-middleware/filter-tools.functional";
import { MetaMCPHandlerContext } from "../../../lib/metamcp/metamcp-middleware/functional-middleware";
import { metaMcpServerPool } from "../../../lib/metamcp/metamcp-server-pool";
import { createMiddlewareEnabledHandlers } from "./handlers";
import { ToolExecutionRequest } from "./types";

function getRequestContext(
  req: ToolExecutionRequest,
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

// Refactored tool execution logic to use middleware
export const executeToolWithMiddleware = async (
  req: ToolExecutionRequest,
  res: express.Response,
  toolArguments: Record<string, unknown>,
) => {
  const { namespaceUuid } = req;
  const toolName = req.params.tool_name;

  try {
    // Get or create persistent OpenAPI session for this namespace
    const mcpServerInstance =
      await metaMcpServerPool.getOpenApiServer(namespaceUuid);
    if (!mcpServerInstance) {
      throw new Error("Failed to get MetaMCP server instance from pool");
    }

    // Use deterministic session ID for OpenAPI endpoints
    const sessionId = `openapi_${namespaceUuid}`;

    // The caller hung up: stop the tool too
    const abort = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) abort.abort();
    });

    // Create middleware-enabled handlers
    const { handlerContext, callToolWithMiddleware } =
      createMiddlewareEnabledHandlers(sessionId, namespaceUuid, {
        ...getRequestContext(req),
        signal: abort.signal,
      });

    // Use middleware-enabled call tool handler
    const callToolRequest: CallToolRequest = {
      method: "tools/call",
      params: {
        name: toolName,
        arguments: toolArguments,
      },
    };

    const result = await mcpServerPool.trackRequest(sessionId, () =>
      callToolWithMiddleware(callToolRequest, handlerContext),
    );

    if (result.isError) {
      const firstBlock = result.content?.[0];
      const message =
        firstBlock && "text" in firstBlock ? firstBlock.text : undefined;
      // Refused by MetaMCP, or the tool ran and failed
      const denied = result._meta?.[ACCESS_DENIED_META] === true;
      return res.status(denied ? 403 : 500).json({
        error: denied ? "Tool access denied" : "Tool execution failed",
        message: message || (denied ? "Tool is inactive" : "The tool failed"),
        timestamp: new Date().toISOString(),
      });
    }

    // Return the result directly (simplified format)
    res.json(result);
  } catch (error) {
    logger.error(`Error executing tool ${toolName}:`, error);

    // Handle different types of errors
    if (error instanceof Error) {
      if (error.message.includes("Unknown tool")) {
        return res.status(404).json({
          error: "Tool not found",
          message: `Tool '${toolName}' not found`,
          timestamp: new Date().toISOString(),
        });
      }

      return res.status(500).json({
        error: "Tool execution failed",
        message: publicErrorMessage(error, "The tool failed"),
        timestamp: new Date().toISOString(),
      });
    }

    res.status(500).json({
      error: "Internal server error",
      message: "Failed to execute tool",
      timestamp: new Date().toISOString(),
    });
  }
};
