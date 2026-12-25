import { sql } from "drizzle-orm";
import express from "express";

import logger from "@/utils/logger";

import { db } from "../db/index";

/** Probes give up after a few seconds: answer before they do. */
const DATABASE_TIMEOUT_MS = 3_000;

let checking: Promise<boolean> | undefined;

/** Whether the database answers. Concurrent requests share one check. */
function databaseAnswers(): Promise<boolean> {
  checking ??= new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), DATABASE_TIMEOUT_MS);
    db.execute(sql`select 1`)
      .then(() => resolve(true))
      .catch((error) => {
        logger.error("Health check: the database does not answer:", error);
        resolve(false);
      })
      .finally(() => clearTimeout(timer));
  }).finally(() => {
    checking = undefined;
  });
  return checking;
}

const healthRouter = express.Router();

/** Whether MetaMCP can serve requests. */
healthRouter.get("/health", async (_req, res) => {
  const database = await databaseAnswers();
  res.status(database ? 200 : 503).json({
    status: database ? "ok" : "error",
    database: database ? "ok" : "unreachable",
  });
});

/** Whether the process runs: restarting it would not bring a database back. */
healthRouter.get("/health/live", (_req, res) => {
  res.json({ status: "ok" });
});

export default healthRouter;
