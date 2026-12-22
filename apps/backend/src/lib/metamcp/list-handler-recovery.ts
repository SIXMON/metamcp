import { ServerParameters } from "@repo/zod-types";

import logger from "@/utils/logger";

import { ConnectedClient } from "./client";
import {
  isRecoverableBackendError,
  isUnauthorizedTransportError,
} from "./session-error";

/**
 * Minimal slice of McpServerPool the recovery wrapper needs. Structural
 * so tests can drive the wrapper with a fake pool.
 */
export interface RecoverySessionPool {
  invalidateServerConnection(
    sessionId: string,
    serverUuid: string,
  ): Promise<void>;
  getSession(
    sessionId: string,
    serverUuid: string,
    params: ServerParameters,
    namespaceUuid?: string,
  ): Promise<ConnectedClient | undefined>;
}

export interface RequestWithSessionRecoveryOptions<T> {
  pool: RecoverySessionPool;
  sessionId: string;
  serverUuid: string;
  /**
   * What to reconnect with. Must hold the headers this session's client
   * forwards: without them the new connection would run with other
   * credentials than the client's. A function is only called when needed.
   */
  params:
    | ServerParameters
    | (() => Promise<ServerParameters | undefined> | undefined);
  namespaceUuid?: string;
  /** Operation label for log lines, e.g. "tools/list". */
  operation: string;
  /** Human-readable server name for log lines. */
  serverName: string;
  /** The (possibly stale) pooled session the caller already holds. */
  session: ConnectedClient;
  /**
   * The actual backend request(s). Re-invoked exactly once on a fresh
   * session if the first invocation fails with a recoverable backend
   * error (session-lost / transport-lost envelope).
   */
  attempt: (session: ConnectedClient) => Promise<T>;
  /** Called when recovery swapped in a fresh session. */
  onFreshSession?: (session: ConnectedClient) => void;
}

/**
 * Runs a request to an upstream server; when its connection turns out to be
 * dead (see session-error.ts), or its OAuth access token expired, opens a new
 * one and sends the request again, once.
 *
 * Without it a dead pooled connection was never evicted: after a restart of
 * the upstream server, the namespace served a "successful" empty list and
 * every call failed until MetaMCP was restarted.
 *
 * Throws when the error is not recoverable, when no fresh session could be
 * established, or when the retry fails: the caller decides whether that
 * excludes one server from an aggregate response or fails the request.
 */
export async function requestWithSessionRecovery<T>(
  opts: RequestWithSessionRecoveryOptions<T>,
): Promise<T> {
  try {
    return await opts.attempt(opts.session);
  } catch (error) {
    const unauthorized = isUnauthorizedTransportError(error);
    if (!unauthorized && !isRecoverableBackendError(error)) {
      throw error;
    }

    const params =
      typeof opts.params === "function" ? await opts.params() : opts.params;
    if (!params) {
      throw new Error(
        `Cannot reconnect to server ${opts.serverUuid} (${opts.serverName}): it is no longer available in this namespace`,
        { cause: error },
      );
    }
    // Reconnecting refreshes the access token; without a refresh token it
    // would only repeat the refusal.
    if (unauthorized && !params.oauth_tokens?.refresh_token) {
      throw error;
    }

    logger.warn(
      `${unauthorized ? "Access token rejected" : "Connection lost"} for server ${opts.serverUuid} (${opts.serverName}) on ${opts.operation}; reconnecting and retrying once. (${
        error instanceof Error ? error.message : String(error)
      })`,
    );

    await opts.pool.invalidateServerConnection(opts.sessionId, opts.serverUuid);

    const fresh = await opts.pool.getSession(
      opts.sessionId,
      opts.serverUuid,
      params,
      opts.namespaceUuid,
    );
    if (!fresh) {
      throw new Error(
        `Failed to re-initialize session for server ${opts.serverUuid} after backend session loss during ${opts.operation}`,
        { cause: error },
      );
    }

    opts.onFreshSession?.(fresh);
    return await opts.attempt(fresh);
  }
}
