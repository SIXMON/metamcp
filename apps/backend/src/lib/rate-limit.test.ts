import type { DatabaseEndpoint } from "@repo/zod-types";
import type express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EndpointRateLimits } from "./rate-limit";

const endpoint = (
  uuid: string,
  settings: Partial<DatabaseEndpoint>,
): DatabaseEndpoint =>
  ({
    uuid,
    enable_max_rate: false,
    enable_client_max_rate: false,
    ...settings,
  }) as DatabaseEndpoint;

const from = (ip: string, headers: Record<string, string> = {}) =>
  ({
    ip,
    headers,
    socket: { remoteAddress: ip },
  }) as unknown as express.Request;

/** How many of `count` requests in a row are allowed. */
const allowed = (
  limits: EndpointRateLimits,
  target: DatabaseEndpoint,
  req: express.Request,
  count: number,
) =>
  Array.from({ length: count }, () => limits.consume(target, req)).filter(
    (wait) => wait === 0,
  ).length;

describe("EndpointRateLimits", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("limits an endpoint from the first request on", () => {
    const limits = new EndpointRateLimits();
    const target = endpoint("e1", {
      enable_max_rate: true,
      max_rate: 10,
      max_rate_seconds: 60,
    });
    expect(allowed(limits, target, from("10.0.0.1"), 15)).toBe(10);
    expect(limits.consume(target, from("10.0.0.2"))).toBeCloseTo(6);

    // 10 per minute: one more every 6 seconds
    vi.advanceTimersByTime(12_000);
    expect(allowed(limits, target, from("10.0.0.1"), 5)).toBe(2);
  });

  it("limits each client on its own, per endpoint", () => {
    const limits = new EndpointRateLimits();
    const settings = {
      enable_client_max_rate: true,
      client_max_rate: 3,
      client_max_rate_seconds: 10,
    };
    const first = endpoint("e1", settings);
    expect(allowed(limits, first, from("10.0.0.1"), 5)).toBe(3);
    expect(allowed(limits, first, from("10.0.0.2"), 5)).toBe(3);
    expect(allowed(limits, endpoint("e2", settings), from("10.0.0.1"), 5)).toBe(
      3,
    );
    vi.advanceTimersByTime(10_001);
    expect(allowed(limits, first, from("10.0.0.1"), 5)).toBe(3);
  });

  it("does not let one client use up the limit of the endpoint", () => {
    const limits = new EndpointRateLimits();
    const target = endpoint("e1", {
      enable_client_max_rate: true,
      client_max_rate: 2,
      client_max_rate_seconds: 60,
      enable_max_rate: true,
      max_rate: 4,
      max_rate_seconds: 60,
    });
    expect(allowed(limits, target, from("10.0.0.1"), 50)).toBe(2);
    expect(allowed(limits, target, from("10.0.0.2"), 50)).toBe(2);
  });

  it("applies edited limits at once", () => {
    const limits = new EndpointRateLimits();
    const settings = { enable_max_rate: true, max_rate_seconds: 60 };
    const req = from("10.0.0.1");
    expect(
      allowed(limits, endpoint("e1", { ...settings, max_rate: 2 }), req, 5),
    ).toBe(2);
    expect(
      allowed(limits, endpoint("e1", { ...settings, max_rate: 4 }), req, 5),
    ).toBe(4);
  });

  it("ignores limits that are off or have no value", () => {
    const limits = new EndpointRateLimits();
    const req = from("10.0.0.1");
    expect(
      allowed(
        limits,
        endpoint("e1", { max_rate: 1, max_rate_seconds: 1 }),
        req,
        5,
      ),
    ).toBe(5);
    expect(
      allowed(limits, endpoint("e1", { enable_max_rate: true }), req, 5),
    ).toBe(5);
  });
});
