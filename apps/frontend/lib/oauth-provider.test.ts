import {
  auth,
  type OAuthDiscoveryState,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ appUrl: "https://metamcp.example" }));
vi.mock("./env", () => ({ getAppUrl: () => env.appUrl }));

/** The OAuth session of the server, as the backend stores it */
const session = vi.hoisted(() => ({
  client_information: null as Record<string, unknown> | null,
  tokens: null as Record<string, unknown> | null,
  refreshes: true,
}));
vi.mock("./trpc", () => ({
  vanillaTrpcClient: {
    frontend: {
      mcpServers: {
        get: { query: async () => ({ success: true, data: {} }) },
      },
      oauth: {
        get: { query: async () => ({ success: true, data: session }) },
        upsert: {
          mutate: async (input: Record<string, unknown>) => {
            Object.assign(session, input);
          },
        },
        refreshToken: {
          mutate: async () => ({ success: session.refreshes }),
        },
      },
    },
  },
}));

import { SignInError } from "./oauth-authorization";
import { createAuthProvider } from "./oauth-provider";

const discovered = (registration_endpoint?: string) =>
  ({
    authorizationServerUrl: "https://auth.example",
    authorizationServerMetadata: {
      issuer: "https://auth.example",
      authorization_endpoint: "https://auth.example/authorize",
      token_endpoint: "https://auth.example/token",
      response_types_supported: ["code"],
      registration_endpoint,
    },
  }) as OAuthDiscoveryState;

const provider = () => createAuthProvider("uuid", "https://mcp.example/mcp");

describe("how MetaMCP presents itself to an authorization server", () => {
  afterEach(() => {
    env.appUrl = "https://metamcp.example";
  });

  it("registers where it can", () => {
    const client = provider();
    expect(client.clientMetadataUrl).toBeUndefined();
    client.saveDiscoveryState(discovered("https://auth.example/register"));
    expect(client.clientMetadataUrl).toBeUndefined();
    expect(client.clientMetadata.application_type).toBe("web");
  });

  it("gives the address of its document where it cannot", () => {
    const client = provider();
    client.saveDiscoveryState(discovered());
    expect(client.clientMetadataUrl).toBe(
      "https://metamcp.example/oauth/client-metadata.json",
    );
  });

  it("has no document without https", () => {
    env.appUrl = "http://localhost:12008";
    const client = provider();
    client.saveDiscoveryState(discovered());
    expect(client.clientMetadataUrl).toBeUndefined();
    expect(client.clientMetadata.application_type).toBe("native");
  });
});

describe("signing in to a server behind Entra", () => {
  const SERVER = "https://mcp.management.azure.com";
  const ISSUER = "https://login.microsoftonline.com/organizations/v2.0";
  const ENTRA = "https://login.microsoftonline.com/organizations/oauth2/v2.0";
  const SCOPE = "api://22bfbae3-f4e7-485f-be43-8cee15065084/MCP.Access";
  const location = { href: "" };

  /** What both answer, as read on 2026-12-25 */
  const documents: Record<string, unknown> = {
    [`${SERVER}/.well-known/oauth-protected-resource`]: {
      resource: SERVER,
      authorization_servers: [ISSUER],
      scopes_supported: [SCOPE],
    },
    [`${ISSUER}/.well-known/openid-configuration`]: {
      issuer: "https://login.microsoftonline.com/{tenantid}/v2.0",
      authorization_endpoint: `${ENTRA}/authorize`,
      token_endpoint: `${ENTRA}/token`,
      jwks_uri: "https://login.microsoftonline.com/organizations/keys",
      response_types_supported: ["code"],
      subject_types_supported: ["pairwise"],
      id_token_signing_alg_values_supported: ["RS256"],
      scopes_supported: ["openid", "profile", "email", "offline_access"],
    },
  };
  const posted: string[] = [];
  const signIn = () =>
    auth(createAuthProvider("uuid", SERVER), {
      serverUrl: SERVER,
      fetchFn: async (url, init) => {
        if (init?.method === "POST") posted.push(String(url));
        const document = documents[String(url)];
        return document
          ? Response.json(document)
          : new Response("", { status: 404 });
      },
    });

  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("window", { location });
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    });
    Object.assign(session, { client_information: null, tokens: null });
    location.href = "";
    posted.length = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("says that a client is needed instead of failing to register", async () => {
    await expect(signIn()).rejects.toEqual(
      new SignInError("needs-client", "login.microsoftonline.com"),
    );
    expect(posted).toEqual([]);
  });

  it("asks for tokens that can be renewed, and notes where", async () => {
    session.client_information = {
      client_id: "c1",
      client_secret: "s3cret",
      token_endpoint_auth_method: "client_secret_post",
      pre_registered: true,
    };
    await expect(signIn()).resolves.toBe("REDIRECT");

    const url = new URL(location.href);
    expect(url.origin + url.pathname).toBe(`${ENTRA}/authorize`);
    expect(url.searchParams.get("client_id")).toBe("c1");
    expect(url.searchParams.get("scope")).toBe(`${SCOPE} offline_access`);
    expect(url.searchParams.has("resource")).toBe(false);
    expect(session).toMatchObject({
      client_information: {
        client_id: "c1",
        client_secret: "s3cret",
        token_endpoint_auth_method: "client_secret_post",
        pre_registered: true,
        issuer: ISSUER,
      },
      expected_state: url.searchParams.get("state"),
    });
    // And again, with the client it now knows the provider of
    await expect(signIn()).resolves.toBe("REDIRECT");
  });

  it("signs in again when the tokens can no longer be renewed", async () => {
    session.client_information = { client_id: "c1", pre_registered: true };
    session.tokens = {
      access_token: "expired",
      token_type: "Bearer",
      refresh_token: "revoked",
    };
    await expect(signIn()).resolves.toBe("REDIRECT");
    // The browser leaves the refresh token to the backend
    expect(posted).toEqual([]);

    session.refreshes = false;
    expect(await createAuthProvider("uuid", SERVER).refresh()).toBe(false);
    session.refreshes = true;
    expect(await createAuthProvider("uuid", SERVER).refresh()).toBe(true);
  });

  it("does not give a client to another provider, nor replace it", async () => {
    const client = {
      client_id: "c1",
      client_secret: "s3cret",
      pre_registered: true,
      issuer: "https://idp.example",
    };
    session.client_information = client;
    await expect(signIn()).rejects.toEqual(
      new SignInError(
        "client-of-another-provider",
        "login.microsoftonline.com",
      ),
    );
    expect(session.client_information).toBe(client);
    expect(location.href).toBe("");
  });
});
