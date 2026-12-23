import type { DatabaseEndpoint } from "@repo/zod-types";
import type express from "express";

import { clientRateLimitKey } from "./request-context";

/**
 * Rate limits of the public endpoints, set by their administrators:
 * - `max_rate` requests per `max_rate_seconds`, for all clients together
 *   (token bucket: bursts up to `max_rate`, refilled continuously);
 * - `client_max_rate` requests per `client_max_rate_seconds`, for each client
 *   (sliding window).
 */

export class TokenBucketRateLimiter {
  private readonly refillPerSecond: number;
  private tokens: number;
  private lastRefill = Date.now();

  constructor(
    private readonly capacity: number,
    seconds: number,
  ) {
    this.refillPerSecond = capacity / seconds;
    this.tokens = capacity;
  }

  /** Seconds to wait before the next request, 0 when this one is allowed. */
  consume(): number {
    const now = Date.now();
    this.tokens = Math.min(
      this.capacity,
      this.tokens + ((now - this.lastRefill) / 1000) * this.refillPerSecond,
    );
    this.lastRefill = now;
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return 0;
    }
    return (1 - this.tokens) / this.refillPerSecond;
  }
}

export class SlidingWindowRateLimiter {
  private requests: number[] = [];

  constructor(
    private readonly maxRequests: number,
    private readonly seconds: number,
  ) {}

  /** Seconds to wait before the next request, 0 when this one is allowed. */
  consume(): number {
    const now = Date.now();
    const cutoff = now - this.seconds * 1000;
    this.requests = this.requests.filter((time) => time > cutoff);
    if (this.requests.length < this.maxRequests) {
      this.requests.push(now);
      return 0;
    }
    return (this.requests[0] - cutoff) / 1000;
  }
}

/** Limiters kept at once: clients choose the header some keys come from. */
const MAX_LIMITERS = 10_000;

interface Limiter {
  consume(): number;
}

/**
 * One limiter per key, created on the first request and rebuilt when its
 * settings change. The least recently used ones go first past the cap.
 */
class Limiters {
  private readonly entries = new Map<
    string,
    { limiter: Limiter; settings: string; idleAfterMs: number; usedAt: number }
  >();

  constructor(
    private readonly create: (rate: number, seconds: number) => Limiter,
  ) {}

  consume(key: string, rate: number, seconds: number): number {
    const settings = `${rate}/${seconds}`;
    let entry = this.entries.get(key);
    if (!entry || entry.settings !== settings) {
      entry = {
        limiter: this.create(rate, seconds),
        settings,
        idleAfterMs: seconds * 1000,
        usedAt: 0,
      };
    }
    entry.usedAt = Date.now();
    this.entries.delete(key);
    this.entries.set(key, entry);
    if (this.entries.size > MAX_LIMITERS) {
      const [oldest] = this.entries.keys();
      this.entries.delete(oldest);
    }
    return entry.limiter.consume();
  }

  /** Forgets the limiters whose period is over: they are full again. */
  cleanup(): void {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (now - entry.usedAt > entry.idleAfterMs) {
        this.entries.delete(key);
      }
    }
  }
}

/** A limit that is switched on, with usable values. */
function limitOf(
  enabled: boolean,
  rate: number | null | undefined,
  seconds: number | null | undefined,
): { rate: number; seconds: number } | undefined {
  if (!enabled || !rate || !seconds || rate < 1 || seconds <= 0) {
    return undefined;
  }
  return { rate, seconds };
}

export class EndpointRateLimits {
  private readonly endpoints = new Limiters(
    (rate, seconds) => new TokenBucketRateLimiter(rate, seconds),
  );
  private readonly clients = new Limiters(
    (rate, seconds) => new SlidingWindowRateLimiter(rate, seconds),
  );

  /** Seconds to wait before the next request, 0 when this one is allowed. */
  consume(endpoint: DatabaseEndpoint, req: express.Request): number {
    const perClient = limitOf(
      endpoint.enable_client_max_rate,
      endpoint.client_max_rate,
      endpoint.client_max_rate_seconds,
    );
    if (perClient) {
      const client = clientRateLimitKey(
        req,
        endpoint.client_max_rate_strategy_key ?? "",
      );
      // First: a client over its own limit must not use up everyone's
      const wait = this.clients.consume(
        `${endpoint.uuid}:${client.slice(0, 300)}`,
        perClient.rate,
        perClient.seconds,
      );
      if (wait > 0) return wait;
    }
    const overall = limitOf(
      endpoint.enable_max_rate,
      endpoint.max_rate,
      endpoint.max_rate_seconds,
    );
    return overall
      ? this.endpoints.consume(endpoint.uuid, overall.rate, overall.seconds)
      : 0;
  }

  cleanup(): void {
    this.endpoints.cleanup();
    this.clients.cleanup();
  }
}
