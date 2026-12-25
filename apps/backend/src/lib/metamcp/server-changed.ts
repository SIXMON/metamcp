import type { DatabaseMcpServer } from "@repo/zod-types";

import logger from "@/utils/logger";

import { namespaceMappingsRepository } from "../../db/repositories";
import { mcpServerPool } from "./mcp-server-pool";
import { clearOverrideCache } from "./metamcp-middleware/tool-overrides.functional";
import { metaMcpServerPool } from "./metamcp-server-pool";
import { serverErrorTracker } from "./server-error-tracker";
import { serverHealth } from "./server-health";
import { serverSnapshots } from "./server-snapshots";
import { convertDbServerToParams } from "./utils";

/**
 * Makes MetaMCP use the new configuration of a server: its connections are
 * replaced as they are used, and what was known of the previous one is
 * dropped. Connections are renewed in the background.
 */
export async function applyServerConfiguration(
  server: DatabaseMcpServer,
  options: {
    resetErrors: boolean;
    /** False when only its name or description changed */
    connectionChanged?: boolean;
  },
): Promise<void> {
  const label = `${server.name} (${server.uuid})`;

  // The crashes counted so far were those of the previous configuration
  if (options.resetErrors) {
    try {
      await serverErrorTracker.resetServerErrorState(server.uuid);
      logger.info(`Reset error status for updated server: ${label}`);
    } catch (error) {
      logger.error(
        `Error resetting error status for updated server ${label}:`,
        error,
      );
    }
  }

  // What it listed may change with its configuration
  await serverSnapshots.forget(server.uuid);
  if (options.connectionChanged ?? true) await serverHealth.forget(server.uuid);

  const params = await convertDbServerToParams(server);
  if (params) {
    mcpServerPool
      .invalidateIdleSession(server.uuid, params)
      .then(() => {
        logger.info(`Refreshed idle session for updated server: ${label}`);
      })
      .catch((error) => {
        logger.error(
          `Error invalidating idle session for updated server ${label}:`,
          error,
        );
      });
  }

  const namespaceUuids =
    await namespaceMappingsRepository.findNamespacesByServerUuid(server.uuid);
  if (namespaceUuids.length === 0) {
    return;
  }
  metaMcpServerPool.invalidateIdleServers(namespaceUuids).catch((error) => {
    logger.error(
      `Error invalidating idle MetaMCP servers after updating server ${label}:`,
      error,
    );
  });
  metaMcpServerPool.invalidateOpenApiSessions(namespaceUuids).catch((error) => {
    logger.error(
      `Error invalidating OpenAPI sessions after updating server ${label}:`,
      error,
    );
  });
  namespaceUuids.forEach((namespaceUuid) => clearOverrideCache(namespaceUuid));
}
