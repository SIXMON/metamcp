import type { Implementation, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ServerParameters } from "@repo/zod-types";

import { createMetaMcpClient } from "../metamcp/client";
import { listAllTools } from "../metamcp/server-snapshots";
import { ProcessManagedStdioTransport } from "../stdio-transport/process-managed-transport";
import { reasonOf } from "./failure-reason";

/**
 * Starts a server next to the one in use, lists its tools and stops it. The
 * connection pool, the crash counter and the snapshots know nothing of it:
 * a version that does not work changes nothing for clients.
 */

// The package and its dependencies may have to be downloaded
const START_TIMEOUT_MS = 180_000;
const LIST_TIMEOUT_MS = 30_000;
const STDERR_KEPT = 2_000;
// Each one can take hundreds of megabytes
const MAX_CONCURRENT = 2;

export class TrialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrialError";
  }
}

export interface Trial {
  serverInfo: Implementation | undefined;
  tools: Tool[];
}

let running = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) {
    // The slot is handed over: `running` does not change
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running++;
  }
  try {
    return await task();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

async function start(params: ServerParameters): Promise<Trial> {
  const { client, transport } = createMetaMcpClient(params);
  if (!client || !transport) {
    throw new TrialError("This server cannot be started");
  }

  let stderr = "";
  if (transport instanceof ProcessManagedStdioTransport) {
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_KEPT);
    });
  }
  try {
    await client.connect(transport, { timeout: START_TIMEOUT_MS });
    const tools = client.getServerCapabilities()?.tools
      ? await listAllTools(
          { client, cleanup: async () => undefined },
          { timeout: LIST_TIMEOUT_MS },
        )
      : [];
    return { serverInfo: client.getServerVersion(), tools };
  } catch (error) {
    const reason = reasonOf(error);
    throw new TrialError(
      stderr.trim() ? `${reason}\n\n${stderr.trim()}` : reason,
    );
  } finally {
    await transport.close().catch(() => undefined);
    await client.close().catch(() => undefined);
  }
}

export const tryServer = (params: ServerParameters): Promise<Trial> =>
  inTurn(() => start(params));
