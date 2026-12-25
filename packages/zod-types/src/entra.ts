/**
 * What Microsoft Entra ID does differently from other authorization servers.
 * Used on both sides: the browser asks for the authorization, the backend
 * renews the tokens.
 */

const ENTRA_HOSTS = new Set([
  "login.microsoftonline.com",
  "login.microsoftonline.us",
  "login.partner.microsoftonline.cn",
]);

export function isEntraUrl(url: string | URL): boolean {
  try {
    return ENTRA_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * The scope to send to Entra so that it goes on renewing the tokens: it only
 * gives a refresh token to a request that asks for `offline_access`, which its
 * own answers and the servers' metadata leave out.
 *
 * Its answers may also list `<resource>/.default` next to the permissions it
 * stands for, a mix that Entra refuses when it is sent back.
 */
export function entraScope(scope: string | undefined): string | undefined {
  const scopes = scope?.split(/\s+/).filter(Boolean) ?? [];
  if (scopes.length === 0) return undefined;
  const all = scopes.find((name) => name.endsWith("/.default"));
  return [...new Set([...(all ? [all] : scopes), "offline_access"])].join(" ");
}
