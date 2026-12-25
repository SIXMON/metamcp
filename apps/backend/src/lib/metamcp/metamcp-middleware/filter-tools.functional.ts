import {
  CallToolMiddleware,
  ListToolsMiddleware,
} from "./functional-middleware";
import {
  getNamespaceToolMappings,
  type ToolRefusal,
} from "./namespace-tool-mappings";

export interface FilterToolsConfig {
  customErrorMessage?: (toolName: string, reason: string) => string;
}

/**
 * Marks, in the `_meta` of a result, a call MetaMCP refused: a tool that ran
 * and failed also answers with `isError`.
 */
export const ACCESS_DENIED_META = "metamcp/accessDenied";

const REASONS: Record<ToolRefusal, string> = {
  inactive: "Tool has been marked as inactive in this namespace",
  pending:
    "Tool is new or changed, and waits for an editor of this namespace to accept it",
  not_read_only:
    "This namespace only exposes the tools their server declares read-only",
};

/** Removes the tools the namespace does not expose from tools/list. */
export function createFilterListToolsMiddleware(): ListToolsMiddleware {
  return (handler) => async (request, context) => {
    const response = await handler(request, context);
    if (!response.tools?.length) return response;

    const mappings = await getNamespaceToolMappings(context.namespaceUuid);
    return {
      ...response,
      tools: response.tools.filter((tool) => !mappings.refusalOf(tool.name)),
    };
  };
}

/**
 * Blocks calls to the tools the namespace does not expose. Goes after the
 * overrides middleware: it knows tools by their original name.
 */
export function createFilterCallToolMiddleware(
  config: FilterToolsConfig = {},
): CallToolMiddleware {
  const errorMessage =
    config.customErrorMessage ??
    ((toolName: string, reason: string) =>
      `Tool "${toolName}" is disallowed in this namespace: ${reason}`);

  return (handler) => async (request, context) => {
    const toolName = request.params.name;
    const mappings = await getNamespaceToolMappings(context.namespaceUuid);
    const refusal = mappings.refusalOf(toolName);
    if (refusal) {
      return {
        content: [
          { type: "text", text: errorMessage(toolName, REASONS[refusal]) },
        ],
        isError: true,
        _meta: { [ACCESS_DENIED_META]: true },
      };
    }
    return handler(request, context);
  };
}
