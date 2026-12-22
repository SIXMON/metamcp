import type { DatabaseMcpServer } from "@repo/zod-types";

import logger from "@/utils/logger";

import { mcpServersRepository } from "../../db/repositories";
import { mcpServerUpdatesRepository } from "../../db/repositories/mcp-server-updates.repo";
import { configService } from "../config.service";
import { serverSnapshots } from "../metamcp/server-snapshots";
import { parseServerLaunch } from "./package-launch";
import { mcpUpdates } from "./update.service";

/**
 * Checks the version of every server once per interval, and installs the
 * updates of those that ask for it. Each check is claimed in the database, so
 * that several MetaMCP instances share the work instead of repeating it.
 */

const FIRST_RUN_MS = 60 * 1000;
const TICK_MS = 10 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const CONCURRENCY = 3;

/** Runs `task` on every item, a few at a time. */
export async function forEachLimited<T>(
  items: T[],
  task: (item: T) => Promise<void>,
): Promise<void> {
  const queue = items.values();
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (const item of queue) await task(item);
    }),
  );
}

async function processServer(
  server: DatabaseMcpServer,
  before: Date,
): Promise<void> {
  try {
    if (!(await mcpServerUpdatesRepository.claimCheck(server.uuid, before))) {
      return;
    }
    const checked = await mcpUpdates.check(server);
    if (checked) await mcpUpdates.updateAutomatically(server, checked);
  } catch (error) {
    logger.warn(
      `Version check of MCP server ${server.name} (${server.uuid}) failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function runDueChecks(): Promise<void> {
  const { checkIntervalHours } = await configService.getMcpUpdateSettings();
  if (checkIntervalHours === 0) return;

  const before = new Date(Date.now() - checkIntervalHours * HOUR_MS);
  const servers = (await mcpServersRepository.findAll()).filter(
    (server) => parseServerLaunch(server).tracked,
  );
  const rows = await mcpServerUpdatesRepository.findByServerUuids(
    servers.map((server) => server.uuid),
  );
  const due = servers.filter(({ uuid }) => {
    const row = rows.get(uuid);
    return (
      row?.policy !== "ignore" &&
      !(row?.attempted_at && row.attempted_at >= before)
    );
  });
  await forEachLimited(due, (server) => processServer(server, before));
}

let timer: NodeJS.Timeout | undefined;

export function startUpdateScheduler(): void {
  serverSnapshots.setListener(mcpUpdates.observe);

  const run = async () => {
    try {
      await runDueChecks();
    } catch (error) {
      logger.error("MCP server version checks failed:", error);
    }
    // Only once it is done: automatic updates can take minutes
    timer = setTimeout(run, TICK_MS);
    timer.unref();
  };
  clearTimeout(timer);
  timer = setTimeout(run, FIRST_RUN_MS);
  timer.unref();
}
