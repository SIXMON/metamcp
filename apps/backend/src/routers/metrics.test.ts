import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import express from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const refreshServerMetrics = vi.hoisted(() => vi.fn());
vi.mock("../lib/metrics/server-state", () => ({ refreshServerMetrics }));

import { countToolCall } from "../lib/metrics/registry";
import metricsRouter from "./metrics";

describe("GET /metrics", () => {
  let server: Server;
  const get = (authorization?: string) =>
    fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/metrics`,
      { headers: authorization ? { authorization } : {} },
    );

  beforeAll(async () => {
    server = express().use(metricsRouter).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
  });
  afterAll(() => {
    server.close();
    vi.unstubAllEnvs();
  });
  beforeEach(() => {
    refreshServerMetrics.mockReset().mockResolvedValue(undefined);
    vi.stubEnv("METRICS_TOKEN", "a-token");
  });

  it("does not exist without a token to protect it", async () => {
    vi.stubEnv("METRICS_TOKEN", " ");
    expect((await get("Bearer ")).status).toBe(404);
  });

  it("refuses a missing or wrong token", async () => {
    for (const authorization of [
      undefined,
      "Bearer wrong",
      "Bearer a-token-and-more",
      "Basic a-token",
    ]) {
      const response = await get(authorization);
      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain("metamcp_");
    }
    expect(refreshServerMetrics).not.toHaveBeenCalled();
  });

  it("serves the calls, whatever name a client made up counted as other", async () => {
    countToolCall({
      server: "Grafana",
      tool: "query",
      status: "SUCCESS",
      durationMs: 300,
    });
    countToolCall({
      server: undefined,
      tool: undefined,
      status: "ERROR",
      durationMs: 1,
    });

    const response = await get("Bearer a-token");
    const text = await response.text();

    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(text).toContain(
      'metamcp_tool_calls_total{server="Grafana",tool="query",status="success"} 1',
    );
    expect(text).toContain(
      'metamcp_tool_calls_total{server="other",tool="other",status="error"} 1',
    );
    expect(text).toContain(
      'metamcp_tool_call_duration_seconds_bucket{le="0.5",server="Grafana"} 1',
    );
    expect(text).toMatch(/metamcp_build_info\{version=".+"\} 1/);
  });

  it("still serves the counters while the database is away", async () => {
    refreshServerMetrics.mockRejectedValue(new Error("no database"));
    expect((await get("Bearer a-token")).status).toBe(200);
  });
});
