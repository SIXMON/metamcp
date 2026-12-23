import { Tool } from "@modelcontextprotocol/sdk/types.js";

import { publishListChanges } from "../list-changes";
import { createToolName, parseToolName } from "../tool-name-parser";
import {
  CallToolMiddleware,
  ListToolsMiddleware,
} from "./functional-middleware";
import {
  clearNamespaceToolMappings,
  getNamespaceToolMappings,
  type NamespaceToolRow,
} from "./namespace-tool-mappings";

/** The tool as the namespace presents it (null in an override: unchanged). */
export function applyToolOverride(
  tool: Tool,
  override: Omit<NamespaceToolRow, "serverUuid" | "toolName" | "status">,
): Tool {
  const parsed = parseToolName(tool.name);
  const overrideName = override.overrideName?.trim();

  // The legacy title hint would conflict with the top-level title: moved
  const { title: legacyTitle, ...ownAnnotations } = tool.annotations ?? {};
  const annotations = {
    ...ownAnnotations,
    ...(override.overrideAnnotations ?? {}),
  };

  return {
    ...tool,
    name:
      overrideName && parsed
        ? createToolName(parsed.serverName, overrideName)
        : tool.name,
    title: override.overrideTitle ?? tool.title ?? legacyTitle,
    // An empty description is a valid override
    description: override.overrideDescription ?? tool.description,
    annotations: Object.keys(annotations).length > 0 ? annotations : undefined,
  };
}

/** Maps the name a client sees back to the tool's original prefixed name. */
export async function mapOverrideNameToOriginal(
  toolName: string,
  namespaceUuid: string,
): Promise<string> {
  const mappings = await getNamespaceToolMappings(namespaceUuid);
  return mappings.originalName(toolName);
}

/** Applies the namespace's names, titles and descriptions to tools/list. */
export function createToolOverridesListToolsMiddleware(): ListToolsMiddleware {
  return (handler) => async (request, context) => {
    const response = await handler(request, context);
    if (!response.tools?.length) return response;

    const mappings = await getNamespaceToolMappings(context.namespaceUuid);
    return {
      ...response,
      tools: response.tools.map((tool) => {
        const mapping = mappings.tool(tool.name);
        return mapping ? applyToolOverride(tool, mapping) : tool;
      }),
    };
  };
}

/** Maps override names back to the original ones in tools/call. */
export function createToolOverridesCallToolMiddleware(): CallToolMiddleware {
  return (handler) => async (request, context) =>
    handler(
      {
        ...request,
        params: {
          ...request.params,
          name: await mapOverrideNameToOriginal(
            request.params.name,
            context.namespaceUuid,
          ),
        },
      },
      context,
    );
}

/** Call after changing the servers or tools of a namespace. */
export function clearOverrideCache(namespaceUuid?: string): void {
  clearNamespaceToolMappings(namespaceUuid);
  publishListChanges(namespaceUuid);
}
