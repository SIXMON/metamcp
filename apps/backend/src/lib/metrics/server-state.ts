import { McpServerErrorStatusEnum } from "@repo/zod-types";

import { mcpServersRepository } from "../../db/repositories";
import { mcpServerUpdatesRepository } from "../../db/repositories/mcp-server-updates.repo";
import { describeServerVersion } from "../mcp-updates/version-view";
import { mcpServerPool, metaMcpServerPool } from "../metamcp";
import {
  clientSessions,
  serverConnections,
  serverError,
  serverUpdateAvailable,
} from "./registry";

/**
 * Brings the metrics about the servers up to date. Two users may each have a
 * server of the same name: their values add up.
 */
export async function refreshServerMetrics(): Promise<void> {
  const servers = await mcpServersRepository.findAll();
  const updates = await mcpServerUpdatesRepository.findByServerUuids(
    servers.map(({ uuid }) => uuid),
  );
  const { perServerCounts } = mcpServerPool.getPoolStatus();

  // Forgets the servers that were renamed or deleted
  for (const gauge of [serverConnections, serverError, serverUpdateAvailable]) {
    gauge.reset();
  }
  for (const server of servers) {
    const labels = { server: server.name };
    const version = describeServerVersion({
      server,
      row: updates.get(server.uuid),
      reportedVersion: undefined,
      job: undefined,
      canSeeConfiguration: false,
      canUpdate: false,
      template: null,
    });
    serverConnections.inc(labels, perServerCounts?.[server.uuid] ?? 0);
    serverError.inc(
      labels,
      Number(server.error_status === McpServerErrorStatusEnum.enum.ERROR),
    );
    if (version.status !== "untracked") {
      serverUpdateAvailable.inc(
        labels,
        Number(version.status === "update_available" && !version.skipped),
      );
    }
  }
  clientSessions.set(metaMcpServerPool.getPoolStatus().active);
}
