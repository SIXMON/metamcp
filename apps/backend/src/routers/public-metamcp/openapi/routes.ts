import { randomBytes } from "node:crypto";

import { ListToolsRequest } from "@modelcontextprotocol/sdk/types.js";
import express from "express";

import {
  ApiKeyAuthenticatedRequest,
  authenticateApiKey,
} from "@/middleware/api-key-oauth.middleware";
import logger from "@/utils/logger";

import { escapeHtml } from "../../../lib/html";
import { mcpServerPool } from "../../../lib/metamcp/mcp-server-pool";
import { metaMcpServerPool } from "../../../lib/metamcp/metamcp-server-pool";
import { lookupEndpoint } from "../../../middleware/lookup-endpoint-middleware";
import { rateLimitMiddleware } from "../../../middleware/rate-limit.middleware";
import { createMiddlewareEnabledHandlers } from "./handlers";
import { generateOpenApiSchema } from "./schema-generator";
import { executeToolWithMiddleware } from "./tool-execution";
import { ToolExecutionRequest } from "./types";

const openApiRouter = express.Router();

// Swagger UI renders what upstream servers write (tool names, descriptions):
// exact files only, and nothing else may run or be contacted from the page.
const SWAGGER_UI = "https://unpkg.com/swagger-ui-dist@5.36.0";
const SWAGGER_UI_INTEGRITY = {
  "swagger-ui.css":
    "sha384-z/AtSaOHGn5MJ5auAHXUypohywlIWLBZo1jeGmhdpVIbCnFhxAH92cwdV41oyINc",
  "swagger-ui-bundle.js":
    "sha384-fUpRgC19yPykTqzdrUbdAg8NTiu16NEKf9U12J+IJWCg8/1mEI8f2+PEIz60Wyd+",
  "swagger-ui-standalone-preset.js":
    "sha384-My2aDM4r2Mbm3ybHcubKm9O9U8FEjvF/O5nGvE9YK5dzqOTbWEKa79RPJ1krdMaF",
};
const swaggerUiFile = (file: keyof typeof SWAGGER_UI_INTEGRITY): string =>
  `"${SWAGGER_UI}/${file}" integrity="${SWAGGER_UI_INTEGRITY[file]}" crossorigin="anonymous"`;

// Generic API endpoint that serves the OpenAPI docs UI
openApiRouter.get(
  "/:endpoint_name/api",
  lookupEndpoint,
  authenticateApiKey,
  async (req, res) => {
    const { endpoint } = req as ApiKeyAuthenticatedRequest;
    const title = escapeHtml(endpoint.name);
    const specUrl = escapeHtml(
      `/metamcp/${encodeURIComponent(endpoint.name)}/api/openapi.json`,
    );

    const nonce = randomBytes(16).toString("base64");

    // Return a simple HTML page with Swagger UI
    const html = `
<!DOCTYPE html>
<html>
<head>
    <title>${title} API Documentation</title>
    <link rel="stylesheet" type="text/css" href=${swaggerUiFile("swagger-ui.css")} />
    <style>
        html {
            box-sizing: border-box;
            overflow: -moz-scrollbars-vertical;
            overflow-y: scroll;
        }
        *, *:before, *:after {
            box-sizing: inherit;
        }
        body {
            margin: 0;
            background: #fafafa;
        }
    </style>
</head>
<body>
    <div id="swagger-ui" data-spec-url="${specUrl}"></div>
    <script src=${swaggerUiFile("swagger-ui-bundle.js")}></script>
    <script src=${swaggerUiFile("swagger-ui-standalone-preset.js")}></script>
    <script nonce="${nonce}">
        window.onload = function() {
            const ui = SwaggerUIBundle({
                url: document.getElementById("swagger-ui").dataset.specUrl,
                dom_id: '#swagger-ui',
                deepLinking: true,
                presets: [
                    SwaggerUIBundle.presets.apis,
                    SwaggerUIStandalonePreset
                ],
                plugins: [
                    SwaggerUIBundle.plugins.DownloadUrl
                ],
                layout: "StandaloneLayout"
            });
        }
    </script>
</body>
</html>`;

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'none'",
        `script-src ${SWAGGER_UI}/ 'nonce-${nonce}'`,
        `style-src ${SWAGGER_UI}/ 'unsafe-inline'`,
        "img-src 'self' data:",
        "connect-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
    );
    res.send(html);
  },
);

// OpenAPI JSON schema endpoint (must come before tool execution routes)
openApiRouter.get(
  "/:endpoint_name/api/openapi.json",
  lookupEndpoint,
  authenticateApiKey,
  async (req, res) => {
    const { namespaceUuid, endpointName } = req as ApiKeyAuthenticatedRequest;

    try {
      // Get or create persistent OpenAPI session for this namespace
      const mcpServerInstance =
        await metaMcpServerPool.getOpenApiServer(namespaceUuid);
      if (!mcpServerInstance) {
        throw new Error("Failed to get MetaMCP server instance from pool");
      }

      // Use deterministic session ID for OpenAPI endpoints
      const sessionId = `openapi_${namespaceUuid}`;

      // Create middleware-enabled handlers
      const { handlerContext, listToolsWithMiddleware } =
        createMiddlewareEnabledHandlers(sessionId, namespaceUuid);

      // Use middleware-enabled list tools handler
      const listToolsRequest: ListToolsRequest = {
        method: "tools/list",
        params: {},
      };

      const result = await mcpServerPool.trackRequest(sessionId, () =>
        listToolsWithMiddleware(listToolsRequest, handlerContext),
      );

      const openApiSchema = await generateOpenApiSchema(
        result.tools || [],
        endpointName,
      );

      res.json(openApiSchema);
    } catch (error) {
      logger.error("Error generating OpenAPI schema:", error);
      res.status(500).json({
        error: "Internal server error",
        message: "Failed to generate OpenAPI schema",
        timestamp: new Date().toISOString(),
      });
    }
  },
);

// Tool execution endpoint for POST requests
openApiRouter.post(
  "/:endpoint_name/api/:tool_name",
  lookupEndpoint,
  authenticateApiKey,
  rateLimitMiddleware,
  express.json({ limit: "10mb" }),
  async (req, res) => {
    await executeToolWithMiddleware(
      req as ToolExecutionRequest,
      res,
      req.body || {},
    );
  },
);

// Tool execution endpoint for GET requests (for tools with no parameters)
openApiRouter.get(
  "/:endpoint_name/api/:tool_name",
  lookupEndpoint,
  authenticateApiKey,
  rateLimitMiddleware,
  async (req, res) => {
    await executeToolWithMiddleware(req as ToolExecutionRequest, res, {});
  },
);

export default openApiRouter;
