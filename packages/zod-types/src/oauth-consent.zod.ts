import { z } from "zod";

// Consent step of the MetaMCP OAuth server: the signed-in user approves or
// refuses an authorization request before any code is issued.

/** Opaque authorization request, as carried by the consent page URL. */
export const OAuthConsentRequestSchema = z.object({
  request: z.string().min(1).max(16384),
});

export const OAuthConsentDescriptionSchema = z.object({
  clientId: z.string(),
  clientName: z.string(),
  clientUri: z.string().nullable(),
  redirectUri: z.string(),
  /** Where the code is sent: shown prominently to the user. */
  redirectOrigin: z.string(),
  /** That is a program running on the user's own computer. */
  redirectsToOwnComputer: z.boolean(),
  scope: z.string(),
  /** Host that vouches for the client; null when it registered itself. */
  publishedBy: z.string().nullable(),
  /** When the client registered itself; null when a host vouches for it. */
  registeredAt: z.string().nullable(),
});
export type OAuthConsentDescription = z.infer<
  typeof OAuthConsentDescriptionSchema
>;

export const OAuthConsentDecisionSchema = OAuthConsentRequestSchema.extend({
  approve: z.boolean(),
});

export const OAuthConsentRedirectSchema = z.object({
  redirectUrl: z.string(),
});
export type OAuthConsentRedirect = z.infer<typeof OAuthConsentRedirectSchema>;
