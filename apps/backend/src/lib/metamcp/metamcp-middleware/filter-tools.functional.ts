import { McpServerStatusEnum } from "@repo/zod-types";

import {
  CallToolMiddleware,
  ListToolsMiddleware,
} from "./functional-middleware";
import { getNamespaceToolMappings } from "./namespace-tool-mappings";

export interface FilterToolsConfig {
  customErrorMessage?: (toolName: string, reason: string) => string;
}

/**
 * Marks, in the `_meta` of a result, a call MetaMCP refused: a tool that ran
 * and failed also answers with `isError`.
 */
export const ACCESS_DENIED_META = "metamcp/accessDenied";

/** Removes the tools that are inactive in the namespace from tools/list. */
export function createFilterListToolsMiddleware(): ListToolsMiddleware {
  return (handler) => async (request, context) => {
    const response = await handler(request, context);
    if (!response.tools?.length) return response;

    const mappings = await getNamespaceToolMappings(context.namespaceUuid);
    return {
      ...response,
      // A tool the namespace does not know yet is active
      tools: response.tools.filter(
        (tool) =>
          mappings.tool(tool.name)?.status !==
          McpServerStatusEnum.enum.INACTIVE,
      ),
    };
  };
}

/**
 * Blocks calls to the tools that are inactive in the namespace. Goes after
 * the overrides middleware: it knows tools by their original name.
 */
export function createFilterCallToolMiddleware(
  config: FilterToolsConfig = {},
): CallToolMiddleware {
  const errorMessage =
    config.customErrorMessage ??
    ((toolName: string, reason: string) =>
      `Tool "${toolName}" is currently inactive and disallowed in this namespace: ${reason}`);

  return (handler) => async (request, context) => {
    const toolName = request.params.name;
    const mappings = await getNamespaceToolMappings(context.namespaceUuid);
    if (mappings.tool(toolName)?.status === McpServerStatusEnum.enum.INACTIVE) {
      return {
        content: [
          {
            type: "text",
            text: errorMessage(
              toolName,
              "Tool has been marked as inactive in this namespace",
            ),
          },
        ],
        isError: true,
        _meta: { [ACCESS_DENIED_META]: true },
      };
    }
    return handler(request, context);
  };
}
