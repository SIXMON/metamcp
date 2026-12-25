import {
  type AccessPrincipal,
  type GetAccountResponse,
  GetAccountResponseSchema,
  type RevokeAccountClientRequest,
  RevokeAccountClientRequestSchema,
  type RevokeAccountSessionRequest,
  RevokeAccountSessionRequestSchema,
} from "@repo/zod-types";
import { z } from "zod";

import { protectedProcedure, router } from "../../trpc";

/** Who asks, and from which of their sessions. */
interface Caller {
  principal: AccessPrincipal;
  sessionId: string;
}

/**
 * What someone sees and ends of their own account. Passwords and two-factor
 * authentication go through better-auth (/api/auth).
 */
export const createAccountRouter = (implementations: {
  get: (caller: Caller) => Promise<GetAccountResponse>;
  revokeSession: (
    input: RevokeAccountSessionRequest,
    caller: Caller,
  ) => Promise<void>;
  revokeClient: (
    input: RevokeAccountClientRequest,
    caller: Caller,
  ) => Promise<void>;
  revokeOthers: (caller: Caller) => Promise<void>;
}) => {
  const callerOf = (ctx: {
    principal: AccessPrincipal;
    session: { id: string };
  }): Caller => ({ principal: ctx.principal, sessionId: ctx.session.id });

  return router({
    get: protectedProcedure
      .output(GetAccountResponseSchema)
      .query(({ ctx }) => implementations.get(callerOf(ctx))),

    revokeSession: protectedProcedure
      .input(RevokeAccountSessionRequestSchema)
      .output(z.void())
      .mutation(({ input, ctx }) =>
        implementations.revokeSession(input, callerOf(ctx)),
      ),

    revokeClient: protectedProcedure
      .input(RevokeAccountClientRequestSchema)
      .output(z.void())
      .mutation(({ input, ctx }) =>
        implementations.revokeClient(input, callerOf(ctx)),
      ),

    revokeOthers: protectedProcedure
      .output(z.void())
      .mutation(({ ctx }) => implementations.revokeOthers(callerOf(ctx))),
  });
};
