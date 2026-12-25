import type { BaseContext } from "@repo/trpc";
import type { AccessPrincipal } from "@repo/zod-types";
import type { Request, Response } from "express";

import type { Session, User } from "./auth";
import { type WebSession, webSessionOf } from "./lib/access/web-session";
import logger from "./utils/logger";

// Extend the base context with Express request/response and auth data
export interface Context extends BaseContext {
  req: Request;
  res: Response;
  user?: User;
  session?: Session;
  principal?: AccessPrincipal;
}

// Create context from Express request/response with auth
export const createContext = async ({
  req,
  res,
}: {
  req: Request;
  res: Response;
}): Promise<Context> => {
  let found: WebSession | null = null;
  try {
    found = await webSessionOf(req);
  } catch (error) {
    // Log error but don't throw - we want to allow unauthenticated requests
    logger.error("Error getting session in tRPC context:", error);
  }

  return { req, res, ...found };
};
