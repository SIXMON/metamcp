import { describe, expect, it } from "vitest";

import { authorizationUrl, type StoredClient } from "./oauth-authorization";

const ENTRA = "https://login.microsoftonline.com/organizations/oauth2/v2.0";

/** The address the SDK builds from what the server announces */
const proposed = (endpoint: string, params: Record<string, string> = {}) => {
  const url = new URL(endpoint);
  for (const [name, value] of Object.entries({
    response_type: "code",
    client_id: "c1",
    code_challenge: "challenge",
    redirect_uri: "https://metamcp.example/fe-oauth/callback",
    state: "state",
    ...params,
  })) {
    url.searchParams.set(name, value);
  }
  return url;
};
const entered = (fields: Record<string, unknown> = {}): StoredClient => ({
  client_id: "c1",
  pre_registered: true,
  ...fields,
});
const read = (url: URL) => ({
  at: url.origin + url.pathname,
  ...Object.fromEntries(url.searchParams),
});

describe("where the user is sent to sign in", () => {
  const announced = "https://idp.example/authorize";

  it("is what the server announces for a client MetaMCP registered", () => {
    const url = proposed(announced, { scope: "read", resource: "https://a" });
    const registered: StoredClient[] = [
      { client_id: "c1", issuer: "https://idp.example", scope: "read write" },
      { client_id: "c1", client_name: "MetaMCP", scope: "read write" },
      { client_id: "c1", client_id_issued_at: 1, scope: "read write" },
    ];
    for (const client of [undefined, ...registered]) {
      expect(authorizationUrl(url, client).href).toBe(url.href);
    }
  });

  it("asks for the entered scope, also saved by an earlier version", () => {
    const url = proposed(announced, { scope: "announced" });
    for (const client of [
      entered({ scope: "api  refresh_token" }),
      { client_id: "c1", redirect_uris: [], scope: "api  refresh_token" },
    ]) {
      expect(read(authorizationUrl(url, client))).toMatchObject({
        at: announced,
        scope: "api  refresh_token",
        state: "state",
      });
    }
  });

  it("goes to the entered endpoint, keeping its own parameters", () => {
    const url = authorizationUrl(
      proposed(announced, { scope: "read", resource: "https://mcp.example" }),
      entered({
        authorization_endpoint:
          "https://accounts.example/auth?access_type=offline&client_id=other",
        token_endpoint: "https://accounts.example/token",
      }),
    );
    expect(read(url)).toEqual({
      at: "https://accounts.example/auth",
      access_type: "offline",
      response_type: "code",
      client_id: "c1",
      code_challenge: "challenge",
      redirect_uri: "https://metamcp.example/fe-oauth/callback",
      state: "state",
      scope: "read",
      resource: "https://mcp.example",
    });
  });

  it("ignores an authorization endpoint without its token endpoint", () => {
    const url = authorizationUrl(
      proposed(announced),
      entered({ authorization_endpoint: "https://accounts.example/auth" }),
    );
    expect(read(url).at).toBe(announced);
  });

  it("asks for a consent with offline_access, and only then", () => {
    const prompt = (scope: string, params = {}, fields = {}) =>
      authorizationUrl(
        proposed(announced, params),
        entered({ scope, ...fields }),
      ).searchParams.get("prompt");
    expect(prompt("api offline_access")).toBe("consent");
    expect(prompt("api", { prompt: "consent" })).toBeNull();
    expect(
      prompt(
        "api offline_access",
        { prompt: "consent" },
        {
          authorization_endpoint: `${announced}?prompt=select_account`,
          token_endpoint: "https://idp.example/token",
        },
      ),
    ).toBe("select_account");
  });

  describe("with Entra", () => {
    const scope = "api://app/MCP.Access";

    it("asks for tokens that can be renewed, without the resource", () => {
      const url = proposed(`${ENTRA}/authorize`, {
        scope,
        resource: "https://mcp.management.azure.com",
      });
      for (const client of [undefined, entered()]) {
        const sent = read(authorizationUrl(url, client));
        expect(sent).toMatchObject({ scope: `${scope} offline_access` });
        expect(sent).not.toHaveProperty("resource");
        expect(sent).not.toHaveProperty("prompt");
      }
    });

    it("does not force a consent when offline_access was entered", () => {
      const url = authorizationUrl(
        proposed(`${ENTRA}/authorize`, { prompt: "consent" }),
        entered({ scope: `${scope} offline_access` }),
      );
      expect(read(url)).toMatchObject({ scope: `${scope} offline_access` });
      expect(url.searchParams.has("prompt")).toBe(false);
    });

    it("uses the endpoint of a tenant", () => {
      const tenant = "https://login.microsoftonline.com/tenant/oauth2/v2.0";
      const url = authorizationUrl(
        proposed(`${ENTRA}/authorize`, { scope }),
        entered({
          authorization_endpoint: `${tenant}/authorize`,
          token_endpoint: `${tenant}/token`,
        }),
      );
      expect(read(url)).toMatchObject({
        at: `${tenant}/authorize`,
        scope: `${scope} offline_access`,
      });
    });

    it("keeps the resource where the scope does not say it", () => {
      const resource = "https://mcp.example/mcp";
      const versioned =
        "https://login.microsoftonline.com/tenant/oauth21/2026-08/authorize";
      for (const url of [
        proposed(`${ENTRA}/authorize`, { resource }),
        proposed(versioned, { resource, scope }),
      ]) {
        expect(read(authorizationUrl(url, undefined))).toMatchObject({
          resource,
        });
      }
    });

    it("is not fooled by a similar host", () => {
      const url = proposed(
        "https://login.microsoftonline.com.evil.example/oauth2/v2.0/authorize",
        { scope },
      );
      expect(authorizationUrl(url, undefined).href).toBe(url.href);
    });
  });
});
