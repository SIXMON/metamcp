import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from "prom-client";

import { VERSION } from "../version";

/**
 * Metrics for Prometheus, read from /metrics. The label values come from the
 * registered servers and tools only: MCP clients may call any name, and each
 * new value is one more series to keep.
 */
export const metricsRegistry = new Registry();
const registers = [metricsRegistry];

/** Without a token nothing is served. */
export const metricsToken = (): string | undefined =>
  process.env.METRICS_TOKEN?.trim() || undefined;

if (metricsToken()) collectDefaultMetrics({ register: metricsRegistry });

new Gauge({
  name: "metamcp_build_info",
  help: "Version of MetaMCP, always 1",
  labelNames: ["version"],
  registers,
}).set({ version: VERSION }, 1);

const toolCalls = new Counter({
  name: "metamcp_tool_calls_total",
  help: "Tool calls received on the endpoints",
  labelNames: ["server", "tool", "status"] as const,
  registers,
});

const toolCallDuration = new Histogram({
  name: "metamcp_tool_call_duration_seconds",
  help: "Time taken to answer tool calls",
  // By server only: each combination makes fourteen series
  labelNames: ["server"] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 300],
  registers,
});

const OTHER = "other";

export function countToolCall(call: {
  /** Undefined when it is not a registered one. */
  server: string | undefined;
  tool: string | undefined;
  status: "SUCCESS" | "ERROR";
  durationMs: number;
}): void {
  const server = call.server ?? OTHER;
  toolCalls.inc({
    server,
    tool: call.tool ?? OTHER,
    status: call.status === "ERROR" ? "error" : "success",
  });
  toolCallDuration.observe({ server }, call.durationMs / 1000);
}

export const clientSessions = new Gauge({
  name: "metamcp_client_sessions",
  help: "Sessions MCP clients have open on the endpoints",
  registers,
});

export const serverConnections = new Gauge({
  name: "metamcp_server_connections",
  help: "Connections to the MCP servers, those kept ready included",
  labelNames: ["server"] as const,
  registers,
});

export const serverError = new Gauge({
  name: "metamcp_server_error",
  help: "Whether an MCP server was disabled after repeated crashes",
  labelNames: ["server"] as const,
  registers,
});

export const serverUpdateAvailable = new Gauge({
  name: "metamcp_server_update_available",
  help: "Whether a newer version of an MCP server exists",
  labelNames: ["server"] as const,
  registers,
});
