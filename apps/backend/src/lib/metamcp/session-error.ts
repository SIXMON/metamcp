/**
 * Classification of the errors of a request to an upstream MCP server: does
 * the pooled connection have to be replaced, and may the request be sent
 * again?
 *
 * Every error matched here means the server did NOT process the request, so
 * replaying it once on a new connection is safe. That is why a timeout never
 * matches: the SDK reports it with the JSON-RPC code -32001, which some
 * servers also use for "Session not found", but the tool may well have run
 * (replaying it would, say, create a ticket twice).
 */

const MAX_CAUSE_DEPTH = 8;

/** "Session not found", "Invalid session ID", "No valid session ID provided" */
const SESSION_LOST_TEXT =
  /session(?: id)? (?:was )?(?:not found|not recognized|expired|terminated)|(?:invalid|unknown|expired|no valid|unrecognized) (?:mcp[- ])?session/i;

/**
 * Codes servers reject an unknown session with: HTTP 404 (the MCP
 * specification) or 400 (older SDK examples), JSON-RPC -32000, -32001 and
 * -32600. Read from the text too: SSE transport errors, and errors rendered
 * by an intermediate layer, only carry them there.
 */
const SESSION_LOST_CODES = new Set([400, 404, -32000, -32001, -32600]);
const SESSION_LOST_CODES_IN_TEXT = /HTTP 40[04]\b|-3200[01]\b|-32600\b/;

/**
 * Raised locally by the SDK when it is asked to send on a transport that is
 * closed: the process exited, or the server closed the stream.
 */
const NOT_CONNECTED = "Not connected";

interface ErrorLink {
  text: string;
  code: number | undefined;
  /** An error of the SDK's Streamable HTTP transport */
  isHttpError: boolean;
}

function codeOf(value: object): number | undefined {
  const { code } = value as { code?: unknown };
  const numeric = typeof code === "string" ? Number(code) : code;
  return typeof numeric === "number" && Number.isFinite(numeric)
    ? numeric
    : undefined;
}

function textOf(value: unknown): string {
  try {
    if (value instanceof Error) return value.message;
    if (typeof value === "object" && value !== null) {
      const rendered = String(value);
      return rendered.startsWith("[object ") ? JSON.stringify(value) : rendered;
    }
    return String(value);
  } catch {
    return "";
  }
}

/** The error, its causes and the JSON-RPC error they may embed. */
function errorChain(error: unknown): ErrorLink[] {
  const links: ErrorLink[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (
    current !== null &&
    current !== undefined &&
    links.length < MAX_CAUSE_DEPTH &&
    !seen.has(current)
  ) {
    seen.add(current);
    links.push({
      text: textOf(current),
      code: typeof current === "object" ? codeOf(current) : undefined,
      isHttpError:
        current instanceof Error &&
        current.message.startsWith("Streamable HTTP error:"),
    });
    if (typeof current !== "object") break;
    const { cause, error: embedded } = current as {
      cause?: unknown;
      error?: unknown;
    };
    current = cause ?? embedded;
  }
  return links;
}

/** The upstream server no longer knows our MCP session. */
export function isBackendSessionLostError(error: unknown): boolean {
  return errorChain(error).some(
    ({ text, code, isHttpError }) =>
      // An established session answered 404: the specification asks the
      // client to start a new one, whatever the body says.
      (isHttpError && code === 404) ||
      (SESSION_LOST_TEXT.test(text) &&
        ((code !== undefined && SESSION_LOST_CODES.has(code)) ||
          SESSION_LOST_CODES_IN_TEXT.test(text))),
  );
}

/** Our own connection to the server is closed. */
export function isBackendTransportLostError(error: unknown): boolean {
  return errorChain(error).some(({ text }) => text.includes(NOT_CONNECTED));
}

/** The connection must be replaced; the request can be sent again. */
export function isRecoverableBackendError(error: unknown): boolean {
  return isBackendSessionLostError(error) || isBackendTransportLostError(error);
}

/**
 * The server's transport answered 401. Only the transport's own status
 * counts: a tool may report the "401 Unauthorized" of a service it called,
 * after having run.
 */
export function isUnauthorizedTransportError(error: unknown): boolean {
  return errorChain(error).some(
    ({ text, code, isHttpError }) =>
      (isHttpError && code === 401) ||
      /^Error POSTing to endpoint \(HTTP 401\)/.test(text),
  );
}
