import type { DatabaseEndpoint } from "@repo/zod-types";
import type express from "express";

import { EndpointRateLimits } from "@/lib/rate-limit";

const endpointRateLimits = new EndpointRateLimits();

setInterval(() => endpointRateLimits.cleanup(), 10 * 60 * 1000).unref();

/** Applies the limits set on the endpoint (mount after lookupEndpoint). */
export const rateLimitMiddleware = (
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
) => {
  const { endpoint } = req as express.Request & { endpoint: DatabaseEndpoint };
  const waitSeconds = endpointRateLimits.consume(endpoint, req);
  if (waitSeconds > 0) {
    res.setHeader("Retry-After", Math.ceil(waitSeconds));
    res.status(429).json({ error: "Rate limit exceeded" });
    return;
  }
  next();
};
