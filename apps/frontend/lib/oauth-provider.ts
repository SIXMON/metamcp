import {
  OAuthClientProvider,
  OAuthDiscoveryState,
} from "@modelcontextprotocol/sdk/client/auth.js";
import {
  OAuthClientInformation,
  OAuthClientMetadata,
  OAuthMetadata,
  OAuthTokens,
  OAuthTokensSchema,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { OAuthClientInformationSchema } from "@repo/zod-types";

import { getServerSpecificKey, SESSION_KEYS } from "./constants";
import { getAppUrl } from "./env";
import {
  authorizationUrl,
  enteredEndpoint,
  isPreRegistered,
  SignInError,
  type StoredClient,
} from "./oauth-authorization";
import { vanillaTrpcClient } from "./trpc";

// base64url (RFC 4648 §5) encoding of a byte array. Uses btoa for the
// classic base64 step then trims/replaces to the url-safe variant. Browsers
// only — the SDK's `auth()` calls this from `state()` which runs in the
// browser path; no need for a Node fallback here.
function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// Issuers and the addresses built from them differ by a final slash
const sameUrl = (a: string, b: string) =>
  a.replace(/\/$/, "") === b.replace(/\/$/, "");

// OAuth client provider that works with a specific MCP server
class DbOAuthClientProvider implements OAuthClientProvider {
  private mcpServerUuid: string;
  protected serverUrl: string;

  constructor(
    mcpServerUuid: string,
    serverUrl: string,
    private readonly confirmRedirect?: (authorizationUrl: URL) => boolean,
  ) {
    this.mcpServerUuid = mcpServerUuid;
    this.serverUrl = serverUrl;
    // No sessionStorage access here: the constructor runs during Next.js SSR
    // for the MCP server detail page, where sessionStorage is undefined.
    // The SERVER_URL seed is deferred to ensureServerUrlStored(), called by
    // the OAuth-flow methods below, all of which are invoked client-side.
  }

  // Seeds SESSION_KEYS.SERVER_URL on first invocation in the browser. The
  // OAuth callback page reads this key to recover the upstream serverUrl, so
  // it must be set before redirectToAuthorization sends the user away. Safe
  // to call repeatedly; a no-op on the server.
  private ensureServerUrlStored() {
    if (typeof window === "undefined") return;
    sessionStorage.setItem(SESSION_KEYS.SERVER_URL, this.serverUrl);
  }

  get redirectUrl() {
    return getAppUrl() + "/fe-oauth/callback";
  }

  // The authorization server of the MCP server, once the SDK has found it
  private discovery?: OAuthDiscoveryState;

  // Called by the SDK before it reads anything else from the provider
  saveDiscoveryState(discovery: OAuthDiscoveryState) {
    this.discovery = discovery;
  }

  // Whether the authorization server lets MetaMCP register
  private get registers(): boolean {
    const metadata = this.discovery?.authorizationServerMetadata;
    return (
      metadata === undefined || metadata.registration_endpoint !== undefined
    );
  }

  // Whether MetaMCP can introduce itself, without a client entered by hand
  private get introducesItself(): boolean {
    return (
      this.registers ||
      (this.discovery?.authorizationServerMetadata
        ?.client_id_metadata_document_supported === true &&
        this.clientMetadataUrl !== undefined)
    );
  }

  // The document that describes MetaMCP (served by the backend, see
  // own-client-document.ts), for servers that accept its address instead of
  // a registration. Only used when there is no registration: the server must
  // be able to reach MetaMCP to read it, which a private one does not allow.
  get clientMetadataUrl(): string | undefined {
    const appUrl = getAppUrl().replace(/\/+$/, "");
    return !this.registers && appUrl.startsWith("https://")
      ? `${appUrl}/oauth/client-metadata.json`
      : undefined;
  }

  get clientMetadata(): OAuthClientMetadata & { application_type: string } {
    return {
      // "web" applications must be reached over https
      application_type: this.redirectUrl.startsWith("https://")
        ? "web"
        : "native",
      redirect_uris: [this.redirectUrl],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      client_name: "MetaMCP",
      client_uri: "https://github.com/metatool-ai/metamcp",
    };
  }

  // Check if the server exists in the database
  private async serverExists() {
    try {
      const result = await vanillaTrpcClient.frontend.mcpServers.get.query({
        uuid: this.mcpServerUuid,
      });
      return result.success && !!result.data;
    } catch (error) {
      console.error("Error checking server existence:", error);
      return false;
    }
  }

  // Asked by the SDK once it knows the authorization server
  async clientInformation(): Promise<StoredClient | undefined> {
    const client = await this.storedClient();
    const provider = this.discovery?.authorizationServerUrl;
    if (!provider) return client;

    if (!client) {
      if (this.introducesItself) return undefined;
      throw new SignInError("needs-client", new URL(provider).host);
    }
    // The SDK would drop this client and register over it
    if (
      isPreRegistered(client) &&
      client.issuer &&
      !sameUrl(client.issuer, provider)
    ) {
      throw new SignInError(
        "client-of-another-provider",
        new URL(provider).host,
      );
    }
    return client;
  }

  // During OAuth flow, we use sessionStorage for temporary data
  // After successful authentication, we'll save to the database
  private async storedClient(): Promise<StoredClient | undefined> {
    try {
      // Check if server exists in the database
      const exists = await this.serverExists();

      if (exists) {
        // Get from database if server exists
        const result = await vanillaTrpcClient.frontend.oauth.get.query({
          mcp_server_uuid: this.mcpServerUuid,
        });
        if (result.success && result.data?.client_information) {
          return await OAuthClientInformationSchema.parseAsync(
            result.data.client_information,
          );
        }
      } else {
        // Get from session storage during OAuth flow
        const key = getServerSpecificKey(
          SESSION_KEYS.CLIENT_INFORMATION,
          this.serverUrl,
        );
        const storedInfo = sessionStorage.getItem(key);
        if (storedInfo) {
          return await OAuthClientInformationSchema.parseAsync(
            JSON.parse(storedInfo),
          );
        }
      }

      return undefined;
    } catch (error) {
      console.error("Error retrieving client information:", error);
      return undefined;
    }
  }

  async saveClientInformation(clientInformation: OAuthClientInformation) {
    this.ensureServerUrlStored();
    // Save to session storage during OAuth flow
    const key = getServerSpecificKey(
      SESSION_KEYS.CLIENT_INFORMATION,
      this.serverUrl,
    );
    sessionStorage.setItem(key, JSON.stringify(clientInformation));

    // If server exists, also save to database
    if (await this.serverExists()) {
      try {
        await vanillaTrpcClient.frontend.oauth.upsert.mutate({
          mcp_server_uuid: this.mcpServerUuid,
          client_information: clientInformation,
        });
      } catch (error) {
        console.error("Error saving client information to database:", error);
      }
    }
  }

  // Without the refresh token: only the backend renews tokens (`refresh()`).
  // Most token endpoints refuse browsers, and the SDK gives up on the sign-in
  // when they say so.
  async tokens(): Promise<OAuthTokens | undefined> {
    const tokens = await this.storedTokens();
    return tokens && { ...tokens, refresh_token: undefined };
  }

  /** Has the backend renew the access token; false when it could not. */
  async refresh(): Promise<boolean> {
    if (!this.mcpServerUuid) return false;
    try {
      const result = await vanillaTrpcClient.frontend.oauth.refreshToken.mutate(
        {
          mcp_server_uuid: this.mcpServerUuid,
        },
      );
      return result.success;
    } catch (error) {
      console.error("Error refreshing tokens:", error);
      return false;
    }
  }

  private async storedTokens(): Promise<OAuthTokens | undefined> {
    try {
      // Check if server exists in the database
      const exists = await this.serverExists();

      if (exists) {
        // Get from database if server exists
        const result = await vanillaTrpcClient.frontend.oauth.get.query({
          mcp_server_uuid: this.mcpServerUuid,
        });
        if (result.success && result.data?.tokens) {
          return await OAuthTokensSchema.parseAsync(result.data.tokens);
        }
      } else {
        // Get from session storage during OAuth flow
        const key = getServerSpecificKey(SESSION_KEYS.TOKENS, this.serverUrl);
        const storedTokens = sessionStorage.getItem(key);
        if (storedTokens) {
          return await OAuthTokensSchema.parseAsync(JSON.parse(storedTokens));
        }
      }

      return undefined;
    } catch (error) {
      console.error("Error retrieving tokens:", error);
      return undefined;
    }
  }

  async saveTokens(tokens: OAuthTokens) {
    // Save to session storage during OAuth flow
    const key = getServerSpecificKey(SESSION_KEYS.TOKENS, this.serverUrl);
    sessionStorage.setItem(key, JSON.stringify(tokens));

    // If server exists, also save to database
    if (await this.serverExists()) {
      try {
        await vanillaTrpcClient.frontend.oauth.upsert.mutate({
          mcp_server_uuid: this.mcpServerUuid,
          tokens,
        });
      } catch (error) {
        console.error("Error saving tokens to database:", error);
      }
    }
  }

  async redirectToAuthorization(proposed: URL) {
    const client = await this.storedClient();
    const url = authorizationUrl(proposed, client);
    // The address may come from metadata served by the upstream server: the
    // user sees where they are sent before leaving the page.
    if (this.confirmRedirect && !this.confirmRedirect(url)) {
      throw new Error("Authorization cancelled");
    }
    if (client) await this.rememberProvider(client);
    this.ensureServerUrlStored();
    window.location.href = url.href;
  }

  // The backend sends the code to the token endpoint of the provider the user
  // was sent to. The SDK notes it on the clients it registers, not on those
  // entered by hand.
  private async rememberProvider(client: StoredClient) {
    const provider = this.discovery?.authorizationServerUrl;
    if (
      !provider ||
      !isPreRegistered(client) ||
      client.issuer ||
      enteredEndpoint(client) ||
      // The SDK also gets here for MetaMCP itself, once its session has ended
      new URL(provider).origin === new URL(getAppUrl()).origin
    ) {
      return;
    }
    await this.saveClientInformation({
      ...client,
      pre_registered: true,
      issuer: provider,
    } as StoredClient);
  }

  // RFC 6749 §10.12 CSRF defence: generate a per-flow random `state`, persist
  // it server-side (`oauth_sessions.expected_state`), and return it for
  // inclusion in the upstream's /authorize URL. The SDK invokes this once
  // per authorize attempt (see `auth.js` in @modelcontextprotocol/sdk). On
  // the callback path the backend compares the echoed value to the
  // persisted one at `exchangeToken` and clears the column on success.
  //
  // The value never round-trips through sessionStorage because the backend
  // is the source of truth — the frontend only needs to forward what the
  // upstream echoed back, which arrives in the callback URL.
  async state(): Promise<string> {
    // 16 random bytes encoded as base64url → ~22 chars, well over the
    // ~128-bit-entropy bar in RFC 6749 §10.10.
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const stateValue = base64UrlEncode(bytes);

    if (await this.serverExists()) {
      try {
        await vanillaTrpcClient.frontend.oauth.upsert.mutate({
          mcp_server_uuid: this.mcpServerUuid,
          expected_state: stateValue,
        });
      } catch (error) {
        // Best-effort. If the upsert fails the upstream redirect still
        // carries `stateValue`, but server-side validation will fall
        // through the back-compat NULL branch — the CSRF check degrades
        // to "skipped" rather than rejecting the flow. That is fail-open
        // for CSRF specifically; PKCE plus `resolveOwnedServerUrl`'s
        // ownership/SSRF guard still cover the practical attack surface.
        // Logged so monitoring can alert on a sustained persistence
        // failure, which would indicate the CSRF layer is silently off.
        console.error("Error persisting expected_state to database:", error);
      }
    }

    return stateValue;
  }

  async saveCodeVerifier(codeVerifier: string) {
    this.ensureServerUrlStored();
    // Save to session storage during OAuth flow
    const key = getServerSpecificKey(
      SESSION_KEYS.CODE_VERIFIER,
      this.serverUrl,
    );
    sessionStorage.setItem(key, codeVerifier);

    // If server exists, also save to database
    if (await this.serverExists()) {
      try {
        await vanillaTrpcClient.frontend.oauth.upsert.mutate({
          mcp_server_uuid: this.mcpServerUuid,
          code_verifier: codeVerifier,
        });
      } catch (error) {
        console.error("Error saving code verifier to database:", error);
      }
    }
  }

  async codeVerifier() {
    // Check if server exists in the database
    const exists = await this.serverExists();

    if (exists) {
      // Get from database if server exists
      try {
        const result = await vanillaTrpcClient.frontend.oauth.get.query({
          mcp_server_uuid: this.mcpServerUuid,
        });
        if (result.success && result.data?.code_verifier) {
          return result.data.code_verifier;
        }
      } catch (error) {
        console.error("Error retrieving code verifier from database:", error);
      }
    }

    // Get from session storage during OAuth flow
    const key = getServerSpecificKey(
      SESSION_KEYS.CODE_VERIFIER,
      this.serverUrl,
    );
    const codeVerifier = sessionStorage.getItem(key);
    if (!codeVerifier) {
      throw new Error("No code verifier saved for session");
    }

    return codeVerifier;
  }

  clear() {
    sessionStorage.removeItem(
      getServerSpecificKey(SESSION_KEYS.CLIENT_INFORMATION, this.serverUrl),
    );
    sessionStorage.removeItem(
      getServerSpecificKey(SESSION_KEYS.TOKENS, this.serverUrl),
    );
    sessionStorage.removeItem(
      getServerSpecificKey(SESSION_KEYS.CODE_VERIFIER, this.serverUrl),
    );
  }
}

// Debug version that overrides redirect URL and allows saving server OAuth metadata
export class DebugDbOAuthClientProvider extends DbOAuthClientProvider {
  get redirectUrl(): string {
    return getAppUrl() + "/fe-oauth/callback/debug";
  }

  saveServerMetadata(metadata: OAuthMetadata) {
    const key = getServerSpecificKey(
      SESSION_KEYS.SERVER_METADATA,
      this.serverUrl,
    );
    sessionStorage.setItem(key, JSON.stringify(metadata));
  }

  getServerMetadata(): OAuthMetadata | null {
    const key = getServerSpecificKey(
      SESSION_KEYS.SERVER_METADATA,
      this.serverUrl,
    );
    const metadata = sessionStorage.getItem(key);
    if (!metadata) {
      return null;
    }
    return JSON.parse(metadata);
  }

  clear() {
    super.clear();
    sessionStorage.removeItem(
      getServerSpecificKey(SESSION_KEYS.SERVER_METADATA, this.serverUrl),
    );
  }
}

// Factory function to create an OAuth provider for a specific MCP server
export function createAuthProvider(
  mcpServerUuid: string,
  serverUrl: string,
  confirmRedirect?: (authorizationUrl: URL) => boolean,
): DbOAuthClientProvider {
  return new DbOAuthClientProvider(mcpServerUuid, serverUrl, confirmRedirect);
}

// Factory function to create a debug OAuth provider for a specific MCP server
export function createDebugAuthProvider(
  mcpServerUuid: string,
  serverUrl: string,
): DebugDbOAuthClientProvider {
  return new DebugDbOAuthClientProvider(mcpServerUuid, serverUrl);
}
