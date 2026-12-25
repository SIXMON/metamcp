import type { Implementation, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ServerParameters } from "@repo/zod-types";

import { createMetaMcpClient } from "../metamcp/client";
import { processOf } from "../metamcp/either-protocol-transport";
import { describeCrash, describeFailure } from "../metamcp/server-health";
import { outputOf } from "../metamcp/server-output";
import { listAllTools } from "../metamcp/server-snapshots";
import { isUpstreamUnauthorizedError } from "../oauth-upstream/token-exchange";
import { launcherBypass } from "../stdio-transport/launcher-bypass";

/**
 * Starts a server next to the one in use, lists its tools and stops it. The
 * connection pool, the crash counter and the snapshots know nothing of it:
 * a version that does not work changes nothing for clients.
 */

// The package and its dependencies may have to be downloaded
const START_TIMEOUT_MS = 180_000;
const LIST_TIMEOUT_MS = 30_000;
// Each one can take hundreds of megabytes
const MAX_CONCURRENT = 2;

export class TrialError extends Error {
  constructor(
    message: string,
    /** The server refused the credentials */
    public readonly authRequired: boolean = false,
  ) {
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
  const { client, transport, launch } = createMetaMcpClient(params);
  if (!client || !transport) {
    throw new TrialError("This server cannot be started");
  }

  let crash: string | undefined;
  const serverProcess = processOf(transport);
  if (serverProcess) {
    serverProcess.onprocesscrash = (exitCode, signal) => {
      crash = describeCrash(exitCode, signal, outputOf(transport));
    };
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
    // The program npx / uvx ran last time may be gone: start it through them
    if (launch?.direct) {
      launcherBypass.forget(launch.params);
      return await start(params);
    }
    throw new TrialError(
      crash ?? describeFailure(error, outputOf(transport)),
      isUpstreamUnauthorizedError(error),
    );
  } finally {
    await transport.close().catch(() => undefined);
    await client.close().catch(() => undefined);
  }
}

export const tryServer = (params: ServerParameters): Promise<Trial> =>
  inTurn(() => start(params));
