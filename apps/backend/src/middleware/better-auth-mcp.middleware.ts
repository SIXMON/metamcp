import type { AccessPrincipal } from "@repo/zod-types";
import express from "express";

import logger from "@/utils/logger";

import type { Session, User } from "../auth";
import { webSessionOf } from "../lib/access/web-session";

/** Only lets people signed in to the web app reach the MCP proxy routes. */
export const betterAuthMcpMiddleware = async (
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
) => {
  try {
    const found = await webSessionOf(req);
    if (!found) {
      return res.status(401).json({
        error: "Authentication required",
        message: "Sign in to MetaMCP first",
      });
    }
    // For the routes behind
    Object.assign(
      req as express.Request & {
        user: User;
        session: Session;
        principal: AccessPrincipal;
      },
      found,
    );
    next();
  } catch (error) {
    logger.error("Better auth middleware error:", error);
    return res.status(500).json({
      error: "Authentication error",
      message: "Failed to verify authentication",
    });
  }
};
