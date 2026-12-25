import type {
  AccessPrincipal,
  GetAccountResponse,
  RevokeAccountClientRequest,
  RevokeAccountSessionRequest,
} from "@repo/zod-types";
import { TRPCError } from "@trpc/server";

import { auth } from "../auth";
import { accountRepository } from "../db/repositories/account.repo";
import { usersRepository } from "../db/repositories/users.repo";
import { activityLog } from "../lib/activity/activity-log.service";
import { configService } from "../lib/config.service";
import { shortAddress } from "../lib/short-address";

interface Caller {
  principal: AccessPrincipal;
  sessionId: string;
}

async function recordRevocation(
  { principal }: Caller,
  details: Record<string, unknown>,
): Promise<void> {
  const user = await usersRepository.findById(principal.userId);
  await activityLog.record({
    actor: principal,
    action: "user.sessions_revoked",
    target: { type: "user", id: principal.userId, label: user?.email },
    details,
  });
}

export const accountImplementations = {
  get: async ({
    principal: { userId },
    sessionId,
  }: Caller): Promise<GetAccountResponse> => {
    const [user, methods, sessions, clients, passwordDisabled] =
      await Promise.all([
        usersRepository.findById(userId),
        usersRepository.getAuthMethods([userId]),
        accountRepository.sessionsOf(userId),
        accountRepository.clientsOf(userId),
        configService.isBasicAuthDisabled(),
      ]);
    const twoFactorEnabled = user?.twoFactorEnabled ?? false;
    const codes = twoFactorEnabled
      ? await auth.api.viewBackupCodes({ body: { userId } })
      : null;
    const signIns = methods.get(userId) ?? [];
    return {
      hasPassword: signIns.includes("credential"),
      hasSso: signIns.some((method) => method !== "credential"),
      passwordSignIn: !passwordDisabled,
      twoFactorEnabled,
      backupCodesLeft: codes?.backupCodes.length ?? null,
      sessions: sessions.map((session) => ({
        ...session,
        ipAddress: shortAddress(session.ipAddress),
        current: session.id === sessionId,
      })),
      clients,
    };
  },

  revokeSession: async (
    { id }: RevokeAccountSessionRequest,
    caller: Caller,
  ): Promise<void> => {
    if (id === caller.sessionId) {
      // Signing out also removes the cookie
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Sign out to end the session in use.",
      });
    }
    if (await accountRepository.revokeSession(caller.principal.userId, id)) {
      await recordRevocation(caller, { scope: "session" });
    }
  },

  revokeClient: async (
    { clientId }: RevokeAccountClientRequest,
    caller: Caller,
  ): Promise<void> => {
    const { userId } = caller.principal;
    if (await accountRepository.revokeClient(userId, clientId)) {
      await recordRevocation(caller, { scope: "client", clientId });
    }
  },

  revokeOthers: async (caller: Caller): Promise<void> => {
    await accountRepository.revokeOthers(
      caller.principal.userId,
      caller.sessionId,
    );
    await recordRevocation(caller, { scope: "others" });
  },
};
