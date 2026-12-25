import type { AccessPrincipal } from "@repo/zod-types";
import type { Request } from "express";

import { auth, type Session, type User } from "../../auth";
import { accessService } from "./access.service";

export interface WebSession {
  user: User;
  session: Session;
  principal: AccessPrincipal;
}

/**
 * Who sends a request of the web app, from its cookies; null for anyone not
 * signed in, and for disabled or deleted accounts.
 *
 * It asks better-auth itself rather than its HTTP handler: the latter limits
 * how many requests an address can make, and all of these would count for one.
 */
export async function webSessionOf(req: Request): Promise<WebSession | null> {
  const { cookie } = req.headers;
  if (!cookie) return null;
  const found = await auth.api.getSession({ headers: new Headers({ cookie }) });
  if (!found) return null;
  const principal = await accessService.getPrincipal(found.user.id);
  return principal && { ...found, principal };
}
