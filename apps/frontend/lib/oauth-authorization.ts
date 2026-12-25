import type { OAuthClientInformation } from "@modelcontextprotocol/sdk/shared/auth.js";
import { entraScope, isEntraUrl } from "@repo/zod-types";

/**
 * The OAuth client MetaMCP uses for a server, as stored: the fields of its
 * registration, or those entered in the settings of the server.
 */
export type StoredClient = OAuthClientInformation & Record<string, unknown>;

/** A sign-in that cannot start until someone changes the server's settings. */
export class SignInError extends Error {
  constructor(
    readonly reason: "needs-client" | "client-of-another-provider",
    /** The provider the server asks to sign in with */
    readonly host: string,
  ) {
    super(`Cannot sign in with ${host}: ${reason}`);
    this.name = "SignInError";
  }
}

/**
 * Whether a client was entered by hand. Those saved before `pre_registered`
 * existed are known by what they lack: a registration gives MetaMCP's name
 * back, or was marked with its issuer.
 */
export function isPreRegistered(client: StoredClient): boolean {
  return (
    client.pre_registered === true ||
    (client.client_name === undefined &&
      client.client_id_issued_at === undefined &&
      client.issuer === undefined)
  );
}

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/**
 * The authorization endpoint entered by hand. Only with its token endpoint:
 * the code would otherwise go to the one the MCP server announces, which may
 * belong to someone else.
 */
export function enteredEndpoint(client: StoredClient): string | undefined {
  return isPreRegistered(client) && text(client.token_endpoint)
    ? text(client.authorization_endpoint)
    : undefined;
}

/**
 * Where to send the user, from the address the SDK proposes: with the endpoint
 * and the scope entered in the settings of the server, which the SDK does not
 * know about, and what Entra needs to renew the tokens.
 */
export function authorizationUrl(
  proposed: URL,
  client: StoredClient | undefined,
): URL {
  const entered = client && isPreRegistered(client) ? client : undefined;
  const endpoint = entered && enteredEndpoint(entered);
  if (!entered && !isEntraUrl(proposed)) return proposed;

  // An endpoint may hold parameters of its own (`access_type`, `prompt`...)
  const url = new URL(endpoint ?? proposed);
  const ownPrompt = endpoint !== undefined && url.searchParams.has("prompt");
  if (endpoint) {
    for (const [name, value] of proposed.searchParams) {
      if (name === "prompt" && ownPrompt) continue;
      url.searchParams.set(name, value);
    }
  }

  const entra = isEntraUrl(url);
  const requested = text(entered?.scope) ?? text(url.searchParams.get("scope"));
  const scope = entra ? entraScope(requested) : requested;
  if (scope) url.searchParams.set("scope", scope);

  // OpenID Connect asks for a consent with `offline_access`, and the SDK
  // follows it. Entra does not need it, and would ask again at every sign-in,
  // also where only administrators may consent and already did.
  if (!ownPrompt) {
    const offline = scope?.split(/\s+/).includes("offline_access");
    if (offline && !entra) url.searchParams.set("prompt", "consent");
    else if (url.searchParams.get("prompt") === "consent") {
      url.searchParams.delete("prompt");
    }
  }

  // The v2.0 endpoint takes the resource from the scope, and refuses the
  // request (AADSTS9010010) when it does not match the parameter
  if (entra && scope && /\/oauth2\/v2\.0\/authorize\/?$/.test(url.pathname)) {
    url.searchParams.delete("resource");
  }
  return url;
}
