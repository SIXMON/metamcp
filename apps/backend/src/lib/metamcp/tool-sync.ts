import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ServerParameters } from "@repo/zod-types";

import logger from "@/utils/logger";

import { toolsRepository } from "../../db/repositories/tools.repo";
import { serverRequiresForwardedHeaders } from "./header-forwarding";
import { clearOverrideCache } from "./metamcp-middleware/tool-overrides.functional";
import { toolsSyncCache } from "./tools-sync-cache";

/**
 * Stores the tools a server lists, when they changed since the last time, and
 * lets its namespaces know. The tools come straight from the server, not from
 * a client: no per-user check applies.
 */
export async function syncServerTools(
  params: Pick<ServerParameters, "uuid" | "name" | "forward_headers">,
  tools: Tool[],
): Promise<void> {
  try {
    if (!toolsSyncCache.hasChanged(params.uuid, tools)) return;

    const input = { tools, mcpServerUuid: params.uuid };
    // A server that receives the client's credentials may list different
    // tools to each: one it leaves out is not gone
    const namespaceUuids = serverRequiresForwardedHeaders(params)
      ? (await toolsRepository.bulkUpsert(input), undefined)
      : (await toolsRepository.syncTools(input)).namespaceUuids;
    // Once stored: a failed write is retried
    toolsSyncCache.update(params.uuid, tools);

    if (namespaceUuids) {
      namespaceUuids.forEach((uuid) => clearOverrideCache(uuid));
    } else {
      clearOverrideCache();
    }
  } catch (error) {
    logger.error(`Error storing the tools of server ${params.name}:`, error);
  }
}
