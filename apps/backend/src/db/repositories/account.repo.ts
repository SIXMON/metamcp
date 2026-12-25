import type { AccountClient } from "@repo/zod-types";
import { and, desc, eq, gt, like, min, ne, or } from "drizzle-orm";

import { db } from "../index";
import {
  oauthAccessTokensTable,
  oauthAuthorizationCodesTable,
  oauthClientsTable,
  sessionsTable,
  twoFactorsTable,
  usersTable,
  verificationsTable,
} from "../schema";

/** The next sign-in asks for a code on every device. */
export async function forgetTrustedDevices(
  executor: Pick<typeof db, "delete">,
  userId: string,
): Promise<void> {
  // As the two-factor plugin of better-auth writes them
  await executor
    .delete(verificationsTable)
    .where(
      and(
        eq(verificationsTable.value, userId),
        like(verificationsTable.identifier, "trust-device-%"),
      ),
    );
}

/** What keeps someone signed in, and their second factor. */
export class AccountRepository {
  async sessionsOf(userId: string) {
    return db
      .select({
        id: sessionsTable.id,
        createdAt: sessionsTable.createdAt,
        lastUsedAt: sessionsTable.updatedAt,
        ipAddress: sessionsTable.ipAddress,
        userAgent: sessionsTable.userAgent,
      })
      .from(sessionsTable)
      .where(
        and(
          eq(sessionsTable.userId, userId),
          gt(sessionsTable.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(sessionsTable.updatedAt));
  }

  /** MCP clients holding a token that still works, or can be renewed. */
  async clientsOf(userId: string): Promise<AccountClient[]> {
    const now = new Date();
    const rows = await db
      .select({
        clientId: oauthClientsTable.client_id,
        name: oauthClientsTable.client_name,
        since: min(oauthAccessTokensTable.created_at),
      })
      .from(oauthAccessTokensTable)
      .innerJoin(
        oauthClientsTable,
        eq(oauthClientsTable.client_id, oauthAccessTokensTable.client_id),
      )
      .where(
        and(
          eq(oauthAccessTokensTable.user_id, userId),
          or(
            gt(oauthAccessTokensTable.expires_at, now),
            gt(oauthAccessTokensTable.refresh_token_expires_at, now),
          ),
        ),
      )
      .groupBy(oauthClientsTable.client_id, oauthClientsTable.client_name)
      .orderBy(oauthClientsTable.client_name);
    return rows.map((row) => ({ ...row, since: row.since ?? now }));
  }

  /** Whether there was such a session of that user. */
  async revokeSession(userId: string, id: string): Promise<boolean> {
    const { rowCount } = await db
      .delete(sessionsTable)
      .where(and(eq(sessionsTable.userId, userId), eq(sessionsTable.id, id)));
    return (rowCount ?? 0) > 0;
  }

  /** Whether that client had access. */
  async revokeClient(userId: string, clientId: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const { rowCount } = await tx
        .delete(oauthAccessTokensTable)
        .where(
          and(
            eq(oauthAccessTokensTable.user_id, userId),
            eq(oauthAccessTokensTable.client_id, clientId),
          ),
        );
      await tx
        .delete(oauthAuthorizationCodesTable)
        .where(
          and(
            eq(oauthAuthorizationCodesTable.user_id, userId),
            eq(oauthAuthorizationCodesTable.client_id, clientId),
          ),
        );
      return (rowCount ?? 0) > 0;
    });
  }

  /** Signs out everywhere but in one session. */
  async revokeOthers(userId: string, keptSessionId: string): Promise<void> {
    await db.transaction(async (tx) => {
      await tx
        .delete(sessionsTable)
        .where(
          and(
            eq(sessionsTable.userId, userId),
            ne(sessionsTable.id, keptSessionId),
          ),
        );
      await tx
        .delete(oauthAccessTokensTable)
        .where(eq(oauthAccessTokensTable.user_id, userId));
      await tx
        .delete(oauthAuthorizationCodesTable)
        .where(eq(oauthAuthorizationCodesTable.user_id, userId));
      await forgetTrustedDevices(tx, userId);
    });
  }

  /** Whether that user had two-factor authentication. */
  async removeTwoFactor(userId: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const { rowCount } = await tx
        .update(usersTable)
        .set({ twoFactorEnabled: false, updatedAt: new Date() })
        .where(
          and(eq(usersTable.id, userId), eq(usersTable.twoFactorEnabled, true)),
        );
      await tx
        .delete(twoFactorsTable)
        .where(eq(twoFactorsTable.userId, userId));
      await forgetTrustedDevices(tx, userId);
      return (rowCount ?? 0) > 0;
    });
  }
}

export const accountRepository = new AccountRepository();
