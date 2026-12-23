/**
 * MetaMCP described as an OAuth client, for the authorization servers of the
 * MCP servers it connects to. Its address is its client_id there: the web
 * app (lib/oauth-provider.ts) derives the same one from the same APP_URL.
 */
export const OWN_CLIENT_DOCUMENT_PATH = "/oauth/client-metadata.json";

/** Undefined without a public https address: it cannot name a client. */
export function ownClientDocument(): Record<string, unknown> | undefined {
  const appUrl = process.env.APP_URL;
  if (!appUrl?.startsWith("https://")) return undefined;
  return {
    client_id: appUrl.replace(/\/+$/, "") + OWN_CLIENT_DOCUMENT_PATH,
    client_name: "MetaMCP",
    client_uri: "https://github.com/metatool-ai/metamcp",
    // Written as the web app sends it (see resolveRedirectUri, oauth.impl.ts)
    redirect_uris: [`${appUrl}/fe-oauth/callback`],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "web",
  };
}
