import { z } from "zod";

// What someone manages about their own account.

/** A browser signed in to MetaMCP. */
export const AccountSessionSchema = z.object({
  id: z.string(),
  /** The one asking */
  current: z.boolean(),
  createdAt: z.date(),
  lastUsedAt: z.date(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
});
export type AccountSession = z.infer<typeof AccountSessionSchema>;

/** An MCP client that signed in to MetaMCP through OAuth. */
export const AccountClientSchema = z.object({
  clientId: z.string(),
  name: z.string(),
  since: z.date(),
});
export type AccountClient = z.infer<typeof AccountClientSchema>;

export const GetAccountResponseSchema = z.object({
  /** False for someone who only signs in through SSO */
  hasPassword: z.boolean(),
  hasSso: z.boolean(),
  /** False when administrators only allow SSO */
  passwordSignIn: z.boolean(),
  twoFactorEnabled: z.boolean(),
  /** Null without two-factor authentication */
  backupCodesLeft: z.number().nullable(),
  sessions: z.array(AccountSessionSchema),
  clients: z.array(AccountClientSchema),
});
export type GetAccountResponse = z.infer<typeof GetAccountResponseSchema>;

export const RevokeAccountSessionRequestSchema = z.object({
  id: z.string().min(1),
});
export type RevokeAccountSessionRequest = z.infer<
  typeof RevokeAccountSessionRequestSchema
>;

export const RevokeAccountClientRequestSchema = z.object({
  clientId: z.string().min(1),
});
export type RevokeAccountClientRequest = z.infer<
  typeof RevokeAccountClientRequestSchema
>;
