import { parseToolName } from "../tool-name-parser";
import type { AuditToolIdentity } from "./audit-requests.functional";
import { getNamespaceToolMappings } from "./namespace-tool-mappings";

/** The server behind a tool name, among those of the namespace. */
export async function resolveToolIdentity(
  toolName: string,
  namespaceUuid: string,
): Promise<AuditToolIdentity> {
  const parsed = parseToolName(toolName);
  if (!parsed) {
    return {};
  }
  const mappings = await getNamespaceToolMappings(namespaceUuid);
  const server = mappings.serverOf(toolName, parsed.serverName);
  return {
    mcpServerUuid: server?.uuid,
    mcpServerName: server?.name ?? parsed.serverName,
    toolName: mappings.tool(mappings.originalName(toolName))?.toolName,
  };
}
