import {
  Client as ModernClient,
  type Progress,
  ProtocolError,
  ProtocolErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport as ModernHttpTransport,
  type Transport as ModernTransport,
} from "@modelcontextprotocol/client";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  Transport,
  TransportSendOptions,
} from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  isJSONRPCErrorResponse,
  isJSONRPCRequest,
  type JSONRPCMessage,
  type JSONRPCRequest,
  LATEST_PROTOCOL_VERSION,
  type MessageExtraInfo,
} from "@modelcontextprotocol/sdk/types.js";

import { ProcessManagedStdioTransport } from "../stdio-transport/process-managed-transport";
import { VERSION } from "../version";

/**
 * Connects to a server whatever version of the protocol it speaks.
 *
 * The protocol of 2026-07-28 replaced the `initialize` handshake and its
 * session by requests that stand alone. Most servers accept both, or only
 * the handshake: they are used as before, message for message. A server
 * that refuses the handshake because it only knows the new protocol is
 * asked again in that one, and its answers are given the previous form: the
 * rest of MetaMCP (and the inspector) sees an ordinary connection.
 */

const MODERN_VERSION = "2026-07-28";

/**
 * How a server that only knows the new protocol may refuse `initialize`:
 * header mismatch, missing capability, unsupported version (the codes of
 * the specification), unknown method, invalid request or parameters.
 */
const HANDSHAKE_REFUSED = new Set([
  -32020, -32021, -32022, -32600, -32601, -32602,
]);

/** The requests both protocols know, answered by the server. */
const FORWARDED = [
  "prompts/list",
  "prompts/get",
  "resources/list",
  "resources/templates/list",
  "resources/read",
  "completion/complete",
] as const;
type ForwardedMethod = (typeof FORWARDED)[number];
const isForwarded = (method: string): method is ForwardedMethod =>
  (FORWARDED as readonly string[]).includes(method);

// The timeouts are those of the caller, which cancels its request
const NO_TIMEOUT_MS = 2 ** 31 - 1;
const DISCOVER_TIMEOUT_MS = 30_000;

interface RpcError {
  code: number;
  message: string;
  data?: unknown;
}

/** The JSON-RPC error in the body of an HTTP error, if there is one. */
function rpcErrorIn(text: string | null | undefined): RpcError | undefined {
  const start = text?.indexOf("{") ?? -1;
  if (!text || start < 0) return undefined;
  try {
    const { error } = JSON.parse(text.slice(start)) as { error?: RpcError };
    return typeof error?.code === "number" && typeof error.message === "string"
      ? { code: error.code, message: error.message, data: error.data }
      : undefined;
  } catch {
    return undefined;
  }
}

const refusesHandshake = (error: RpcError | undefined): boolean =>
  error !== undefined && HANDSHAKE_REFUSED.has(error.code);

/** What only the new protocol says of a result. */
function withoutModernFields(result: object): Record<string, unknown> {
  const {
    resultType: _resultType,
    ttlMs: _ttlMs,
    cacheScope: _cacheScope,
    ...rest
  } = result as Record<string, unknown>;
  return rest;
}

/** Capabilities of the server that exist in the previous protocol too. */
function previousCapabilities(client: ModernClient): Record<string, unknown> {
  const { tools, prompts, resources, completions } =
    client.getServerCapabilities() ?? {};
  // No subscriptions: they are not translated
  return {
    ...(tools ? { tools: {} } : {}),
    ...(prompts ? { prompts: {} } : {}),
    ...(resources ? { resources: {} } : {}),
    ...(completions ? { completions: {} } : {}),
  };
}

/** Answers the messages of a client of the previous protocol. */
class ModernServer {
  private readonly inProgress = new Map<string | number, AbortController>();

  private constructor(
    private readonly client: ModernClient,
    private readonly reply: (message: JSONRPCMessage) => void,
  ) {}

  static async connect(
    transport: ModernTransport,
    reply: (message: JSONRPCMessage) => void,
  ): Promise<ModernServer> {
    const client = new ModernClient(
      { name: "metamcp-client", version: VERSION },
      {
        capabilities: {},
        versionNegotiation: { mode: { pin: MODERN_VERSION } },
        inputRequired: { autoFulfill: false },
        // Results are passed on, not judged
        jsonSchemaValidator: {
          getValidator: () => (input) => ({
            valid: true,
            data: input as never,
            errorMessage: undefined,
          }),
        },
      },
    );
    await client.connect(transport, { timeout: DISCOVER_TIMEOUT_MS });
    return new ModernServer(client, reply);
  }

  async handle(message: JSONRPCMessage): Promise<void> {
    if (!("method" in message)) return;
    if (!isJSONRPCRequest(message)) {
      if (message.method === "notifications/cancelled") {
        const { requestId } = (message.params ?? {}) as {
          requestId?: string | number;
        };
        if (requestId !== undefined) this.inProgress.get(requestId)?.abort();
      }
      return;
    }

    const { id } = message;
    const abort = new AbortController();
    this.inProgress.set(id, abort);
    try {
      const result = await this.answer(message, abort.signal);
      this.reply({ jsonrpc: "2.0", id, result: withoutModernFields(result) });
    } catch (error) {
      // The caller gave up, and expects no answer
      if (abort.signal.aborted) return;
      this.refuse(id, error);
    } finally {
      this.inProgress.delete(id);
    }
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  private async answer(
    { id: _id, method, params }: JSONRPCRequest,
    signal: AbortSignal,
  ): Promise<object> {
    const progressToken = params?._meta?.progressToken;
    const options = {
      signal,
      timeout: NO_TIMEOUT_MS,
      ...(progressToken !== undefined
        ? {
            onprogress: (progress: Progress) =>
              this.reply({
                jsonrpc: "2.0",
                method: "notifications/progress",
                params: { ...progress, progressToken },
              }),
          }
        : {}),
    };

    switch (method) {
      case "initialize":
        return {
          protocolVersion:
            (params?.protocolVersion as string | undefined) ??
            LATEST_PROTOCOL_VERSION,
          capabilities: previousCapabilities(this.client),
          serverInfo: this.client.getServerVersion() ?? {
            name: "",
            version: "",
          },
          instructions: this.client.getInstructions(),
        };
      case "ping":
        return {};
      case "tools/list":
        // Through the client: it learns the arguments that tools want
        // repeated in HTTP headers. "refresh": MetaMCP has its own cache
        return this.client.listTools(params as never, {
          ...options,
          cacheMode: "refresh",
        });
      case "tools/call":
        return this.client.callTool(params as never, options);
      default:
        if (isForwarded(method)) {
          return this.client.request({ method, params } as never, options);
        }
        throw new ProtocolError(
          ProtocolErrorCode.MethodNotFound,
          `Method not found: ${method}`,
        );
    }
  }

  /** Reports a failure as the transport of the previous protocol would. */
  private refuse(id: string | number, error: unknown): void {
    const rpcError =
      error instanceof ProtocolError
        ? error
        : error instanceof SdkHttpError && error.status !== 401
          ? rpcErrorIn(error.data.text as string | undefined)
          : undefined;
    if (rpcError) {
      const { code, message, data } = rpcError;
      this.reply({ jsonrpc: "2.0", id, error: { code, message, data } });
      return;
    }
    throw error instanceof SdkHttpError
      ? new StreamableHTTPError(error.status, error.message)
      : error;
  }
}

interface HttpOptions {
  fetch: typeof fetch;
  requestInit?: RequestInit;
}

export class EitherProtocolTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage, extra?: MessageExtraInfo) => void;

  /** Set once the server turned out to only know the new protocol */
  private modern?: ModernServer;
  /** What a local server says goes there from the moment it is asked in it */
  private modernPipe?: ModernTransport;
  /** The handshake, until the server answered it */
  private handshake?: JSONRPCRequest;
  private closed = false;

  private constructor(
    /** Used first: servers that know the handshake keep it. */
    private readonly wire:
      | ProcessManagedStdioTransport
      | StreamableHTTPClientTransport,
    private readonly openHttp?: () => ModernTransport,
  ) {
    wire.onclose = () => {
      this.onclose?.();
      this.modernPipe?.onclose?.();
    };
    wire.onerror = (error) => this.onerror?.(error);
    wire.onmessage = (message: JSONRPCMessage, extra?: MessageExtraInfo) =>
      this.receive(message, extra);
  }

  /** A server reached by URL (Streamable HTTP). */
  static http(url: URL, options: HttpOptions): EitherProtocolTransport {
    return new EitherProtocolTransport(
      new StreamableHTTPClientTransport(url, options),
      () => new ModernHttpTransport(url, options),
    );
  }

  /** A local server: the same process is asked in the other protocol. */
  static stdio(process: ProcessManagedStdioTransport): EitherProtocolTransport {
    return new EitherProtocolTransport(process);
  }

  /** The process of a local server. */
  get process(): ProcessManagedStdioTransport | undefined {
    return this.wire instanceof ProcessManagedStdioTransport
      ? this.wire
      : undefined;
  }

  get sessionId(): string | undefined {
    return this.wire instanceof StreamableHTTPClientTransport
      ? this.wire.sessionId
      : undefined;
  }

  setProtocolVersion(version: string): void {
    if (this.wire instanceof StreamableHTTPClientTransport) {
      this.wire.setProtocolVersion(version);
    }
  }

  /** Ends the session on the server; there is none in the new protocol. */
  async terminateSession(): Promise<void> {
    if (this.wire instanceof StreamableHTTPClientTransport && !this.modern) {
      await this.wire.terminateSession();
    }
  }

  start(): Promise<void> {
    return this.wire.start();
  }

  async send(
    message: JSONRPCMessage,
    options?: TransportSendOptions,
  ): Promise<void> {
    if (this.modern) return this.modern.handle(message);

    const handshake =
      isJSONRPCRequest(message) && message.method === "initialize"
        ? message
        : undefined;
    if (handshake) this.handshake = handshake;
    try {
      await this.sendOnWire(message, options);
    } catch (error) {
      if (
        !handshake ||
        !(error instanceof StreamableHTTPError) ||
        !refusesHandshake(rpcErrorIn(error.message))
      ) {
        throw error;
      }
      this.handshake = undefined;
      const modern = await this.switchProtocol();
      if (!modern) throw error;
      await modern.handle(handshake);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.modern?.close().catch(() => undefined);
    await this.wire.close();
  }

  private sendOnWire(
    message: JSONRPCMessage,
    options?: TransportSendOptions,
  ): Promise<void> {
    return this.wire instanceof StreamableHTTPClientTransport
      ? this.wire.send(message, options)
      : this.wire.send(message);
  }

  private receive(message: JSONRPCMessage, extra?: MessageExtraInfo): void {
    if (this.modernPipe) {
      this.modernPipe.onmessage?.(message as never);
      return;
    }
    const handshake = this.handshake;
    if (handshake && "id" in message && message.id === handshake.id) {
      this.handshake = undefined;
      if (isJSONRPCErrorResponse(message) && refusesHandshake(message.error)) {
        this.switchProtocol()
          .then((modern) =>
            modern
              ? modern.handle(handshake)
              : this.onmessage?.(message, extra),
          )
          .catch((error: Error) => this.onerror?.(error));
        return;
      }
    }
    this.onmessage?.(message, extra);
  }

  /** Undefined when the server does not speak the new protocol either. */
  private async switchProtocol(): Promise<ModernServer | undefined> {
    try {
      const modern = await ModernServer.connect(this.openModern(), (message) =>
        this.onmessage?.(message),
      );
      if (this.closed) {
        await modern.close();
        return undefined;
      }
      this.modern = modern;
      return modern;
    } catch {
      this.modernPipe = undefined;
      return undefined;
    }
  }

  private openModern(): ModernTransport {
    if (this.openHttp) return this.openHttp();
    const pipe: ModernTransport & { stderr: null; pid: null } = {
      // What the SDK recognizes a local server by
      stderr: null,
      pid: null,
      // The process runs already, and is stopped by `close` above
      start: async () => undefined,
      close: async () => undefined,
      send: (message) => this.wire.send(message as JSONRPCMessage),
    };
    this.modernPipe = pipe;
    return pipe;
  }
}

/** The process behind a transport, when it runs a local server. */
export function processOf(
  transport: Transport | undefined,
): ProcessManagedStdioTransport | undefined {
  if (transport instanceof EitherProtocolTransport) return transport.process;
  return transport instanceof ProcessManagedStdioTransport
    ? transport
    : undefined;
}
