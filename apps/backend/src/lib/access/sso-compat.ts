/**
 * What earlier versions agreed on with identity providers and stored in the
 * database. better-auth 1.7 changed both the callback address and the account
 * identifier; keeping the former ones means that upgrading asks nothing of
 * operators, and that everybody finds their account back.
 */

const CALLBACK_PATH = "/api/auth/oauth2/callback/";
const BETTER_AUTH_CALLBACK_PATH = "/api/auth/callback/";

/** The address registered at the identity provider */
export function ssoCallbackUrl(appUrl: string, providerId: string): string {
  return appUrl.replace(/\/+$/, "") + CALLBACK_PATH + providerId;
}

/** The route better-auth answers for the address registered at the provider */
export function toCurrentCallbackPath(pathname: string): string {
  return pathname.startsWith(CALLBACK_PATH)
    ? BETTER_AUTH_CALLBACK_PATH + pathname.slice(CALLBACK_PATH.length)
    : pathname;
}

/**
 * Identifies a person at the provider: the `id` of their profile when it has
 * one, else the OpenID Connect subject. Empty when there is neither, which
 * better-auth refuses.
 */
export function ssoAccountId(profile: Record<string, unknown>): string {
  for (const value of [profile.id, profile.sub]) {
    if (value !== undefined && value !== null && value !== "") {
      return String(value);
    }
  }
  return "";
}
