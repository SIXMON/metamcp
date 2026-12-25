import { z } from "zod";

/** What asks for someone's attention: shown on the home page, and alerted. */
export const AttentionKindEnum = z.enum([
  // The last connection to an MCP server failed
  "server_error",
  // An MCP server refuses the credentials MetaMCP has for it
  "server_auth",
  // The version in use has known vulnerabilities
  "vulnerability",
  "update",
  // A namespace holds new or changed tools until someone accepts them
  "tools_review",
  // An API key expired or is about to
  "api_key_expiry",
]);
export type AttentionKind = z.infer<typeof AttentionKindEnum>;

/** Told by default: an update is not a problem. */
export const DEFAULT_ALERT_KINDS: AttentionKind[] = [
  "server_error",
  "server_auth",
  "vulnerability",
  "tools_review",
  "api_key_expiry",
];

export const AttentionItemSchema = z.object({
  kind: AttentionKindEnum,
  /** What it is about: a server, a namespace or an API key */
  subject: z.object({ uuid: z.string(), name: z.string() }),
  /** Belongs to the organisation rather than to the reader */
  organisation: z.boolean(),
  since: z.string().nullable(),
  /** Tools to review, vulnerabilities */
  count: z.number().optional(),
  /** The version to update to */
  version: z.string().optional(),
  /** The highest severity among the vulnerabilities */
  severity: z.string().optional(),
  expiresAt: z.string().optional(),
});
export type AttentionItem = z.infer<typeof AttentionItemSchema>;

/** How far someone is in giving MCP clients access to their servers. */
export const SetupProgressSchema = z.object({
  servers: z.number(),
  namespaces: z.number(),
  endpoints: z.number(),
  apiKeys: z.number(),
  /** Whether a client ever called a tool */
  called: z.boolean(),
});
export type SetupProgress = z.infer<typeof SetupProgressSchema>;

export const GetAttentionResponseSchema = z.object({
  items: z.array(AttentionItemSchema),
  progress: SetupProgressSchema,
});
export type GetAttentionResponse = z.infer<typeof GetAttentionResponseSchema>;

export const AlertSettingsSchema = z.object({
  mail: z.boolean(),
  kinds: z.array(AttentionKindEnum),
  /** Only its start and end: the address usually holds a secret */
  webhookPreview: z.string().nullable(),
  /** Whether this MetaMCP can send mails (SMTP_URL) */
  mailAvailable: z.boolean(),
  /** Whether the user may set a webhook */
  webhookAvailable: z.boolean(),
});
export type AlertSettings = z.infer<typeof AlertSettingsSchema>;

export const UpdateAlertSettingsRequestSchema = z.object({
  mail: z.boolean(),
  kinds: z.array(AttentionKindEnum),
  /** Unset: unchanged; null: removed */
  webhookUrl: z
    .url({ protocol: /^https?$/, error: "validation:url.invalidUrl" })
    .max(2000)
    .nullable()
    .optional(),
  language: z.string().max(10).optional(),
});
export type UpdateAlertSettingsRequest = z.infer<
  typeof UpdateAlertSettingsRequestSchema
>;

export const TestAlertResponseSchema = z.object({
  mail: z
    .object({ sent: z.boolean(), error: z.string().optional() })
    .nullable(),
  webhook: z
    .object({ sent: z.boolean(), error: z.string().optional() })
    .nullable(),
});
export type TestAlertResponse = z.infer<typeof TestAlertResponseSchema>;
