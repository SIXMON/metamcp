import type express from "express";

/**
 * Owner (web user id) of each MCP inspector proxy session. Inspector sessions
 * are keyed by random ids only; without this, any signed-in user who learned
 * an id could send messages through someone else's session.
 */
type ProxySession = {
  userId: string;
  /** Namespace the session was opened on; undefined for a server session */
  namespaceUuid?: string;
  close?: () => Promise<void>;
  createdAt: number;
};

const owners = new Map<string, ProxySession>();

/**
 * Open inspector sessions per user. Each one holds a connection (or a
 * process) to the inspected server: past the cap, the user's oldest session
 * is closed.
 */
export const MAX_INSPECTOR_SESSIONS_PER_USER = 20;

export function recordProxySessionOwner(
  sessionId: string,
  userId: string,
  close?: () => Promise<void>,
  namespaceUuid?: string,
): void {
  owners.set(sessionId, {
    userId,
    namespaceUuid: namespaceUuid?.toLowerCase(),
    close,
    createdAt: Date.now(),
  });
  const sessions = [...owners.entries()].filter(
    ([, session]) => session.userId === userId,
  );
  if (sessions.length <= MAX_INSPECTOR_SESSIONS_PER_USER) return;
  sessions.sort(([, a], [, b]) => a.createdAt - b.createdAt);
  const [oldest] = sessions;
  if (!oldest) return;
  const [oldestId, oldestSession] = oldest;
  owners.delete(oldestId);
  oldestSession.close?.().catch(() => undefined);
}

export function forgetProxySession(sessionId: string): void {
  owners.delete(sessionId);
}

/** Whether a session was opened on this namespace. */
export function isProxySessionOfNamespace(
  sessionId: string,
  namespaceUuid: string,
): boolean {
  return owners.get(sessionId)?.namespaceUuid === namespaceUuid.toLowerCase();
}

/** Every session id a request refers to: header and, for SSE, query string. */
function requestedSessionIds(req: express.Request): string[] {
  const ids = [req.headers["mcp-session-id"], req.query.sessionId];
  return [...new Set(ids.filter((id): id is string => typeof id === "string"))];
}

/**
 * The session id a request refers to. Requests naming two different sessions
 * never get past requireProxySessionOwner.
 */
export function proxySessionId(req: express.Request): string | undefined {
  return requestedSessionIds(req)[0];
}

/**
 * Express middleware (mount after the session auth middleware): requests that
 * reference an existing session must come from its owner.
 */
export function requireProxySessionOwner(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const [sessionId, otherId] = requestedSessionIds(req);
  if (!sessionId) {
    next();
    return;
  }
  // Checking one and serving the other would open someone else's session
  if (otherId) {
    res.status(400).end("Conflicting session ids");
    return;
  }
  const userId = (req as express.Request & { user?: { id?: string } }).user?.id;
  if (!userId || owners.get(sessionId)?.userId !== userId) {
    res.status(404).end("Session not found");
    return;
  }
  next();
}
