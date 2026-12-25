import {
  McpServerErrorStatusEnum,
  type McpServerHealth,
} from "@repo/zod-types";

import logger from "@/utils/logger";

import {
  mcpServerHealthRepository,
  type McpServerHealthRow,
} from "../../db/repositories/mcp-server-health.repo";
import { reasonOf } from "../mcp-updates/failure-reason";
import { isUpstreamUnauthorizedError } from "../oauth-upstream/token-exchange";

/**
 * Remembers how the last connections to each server went, and why they
 * failed: the logs hold it too, but only administrators read them, and only
 * until MetaMCP restarts.
 */

/** A server that keeps working is not written down at every connection. */
const SUCCESS_WRITE_INTERVAL_MS = 60 * 1000;
const MAX_ERROR_LENGTH = 6_000;

/** The reason first, then the end of what the server printed. */
export function describeFailure(error: unknown, output: string = ""): string {
  const reason = reasonOf(error);
  return (output ? `${reason}\n\n${output}` : reason).slice(
    0,
    MAX_ERROR_LENGTH,
  );
}

export function describeCrash(
  exitCode: number | null,
  signal: string | null,
  output: string,
): string {
  return describeFailure(
    `The process stopped (${signal ? `signal ${signal}` : `exit code ${exitCode ?? "unknown"}`})`,
    output,
  );
}

class ServerHealthTracker {
  // When each server was last written down as working
  private readonly working = new Map<string, number>();

  async succeeded(serverUuid: string): Promise<void> {
    const now = Date.now();
    if (now - (this.working.get(serverUuid) ?? 0) < SUCCESS_WRITE_INTERVAL_MS) {
      return;
    }
    this.working.set(serverUuid, now);
    await this.save(serverUuid, {
      last_success_at: new Date(now),
      needs_auth: false,
    });
  }

  async failed(
    serverUuid: string,
    message: string,
    options: { error?: unknown; authRequired?: boolean } = {},
  ): Promise<void> {
    this.working.delete(serverUuid);
    await this.save(serverUuid, {
      last_error_at: new Date(),
      last_error: message,
      needs_auth:
        options.authRequired ?? isUpstreamUnauthorizedError(options.error),
    });
  }

  /** Its configuration changed: nothing is known of the new one. */
  async forget(serverUuid: string): Promise<void> {
    this.working.delete(serverUuid);
    try {
      await mcpServerHealthRepository.delete(serverUuid);
    } catch (error) {
      logger.error(`Error forgetting the health of ${serverUuid}:`, error);
    }
  }

  private async save(
    serverUuid: string,
    change: Parameters<typeof mcpServerHealthRepository.save>[1],
  ): Promise<void> {
    try {
      await mcpServerHealthRepository.save(serverUuid, change);
    } catch (error) {
      // Ad-hoc and deleted servers have no row to refer to
      logger.debug(`Could not record the health of ${serverUuid}:`, error);
    }
  }
}

export const serverHealth = new ServerHealthTracker();

/** Whether the last thing known of a server is that it failed. */
export const isFailing = (row: McpServerHealthRow | undefined): boolean =>
  !!row?.last_error_at &&
  (!row.last_success_at || row.last_error_at > row.last_success_at);

export function healthOf(
  server: { error_status?: string },
  row: McpServerHealthRow | undefined,
  options: { withError: boolean },
): McpServerHealth {
  const disabled = server.error_status === McpServerErrorStatusEnum.enum.ERROR;
  const failing = disabled || isFailing(row);
  return {
    status: failing
      ? row?.needs_auth
        ? "auth_required"
        : "failing"
      : row?.last_success_at
        ? "working"
        : "untested",
    disabled,
    lastSuccessAt: row?.last_success_at?.toISOString() ?? null,
    lastErrorAt: failing ? (row?.last_error_at?.toISOString() ?? null) : null,
    lastError: failing && options.withError ? (row?.last_error ?? null) : null,
  };
}
