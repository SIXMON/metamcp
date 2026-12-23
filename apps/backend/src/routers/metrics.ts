import express from "express";

import { metricsRegistry, metricsToken } from "../lib/metrics/registry";
import { refreshServerMetrics } from "../lib/metrics/server-state";
import { hashToken, matchesTokenHash } from "../lib/secrets/token-hash";
import logger from "../utils/logger";

const metricsRouter: express.Router = express.Router();

/** Metrics for Prometheus, for who holds METRICS_TOKEN. */
metricsRouter.get("/metrics", async (req, res) => {
  const token = metricsToken();
  if (!token) {
    res.status(404).json({ error: "METRICS_TOKEN is not set" });
    return;
  }
  const presented = /^Bearer +(\S+)$/i.exec(req.headers.authorization ?? "");
  if (!matchesTokenHash(presented?.[1], hashToken(token))) {
    res
      .status(401)
      .set("WWW-Authenticate", "Bearer")
      .json({ error: "The token is missing or wrong" });
    return;
  }
  try {
    await refreshServerMetrics();
  } catch (error) {
    // The counters are worth more than nothing while the database is away
    logger.error("Failed to refresh the metrics of the servers:", error);
  }
  res
    .set("Content-Type", metricsRegistry.contentType)
    .send(await metricsRegistry.metrics());
});

export default metricsRouter;
