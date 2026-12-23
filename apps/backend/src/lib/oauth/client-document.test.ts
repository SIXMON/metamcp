import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchPublicJson: vi.fn(),
  getClient: vi.fn(),
  saveDocumentClient: vi.fn(),
  setAuthCode: vi.fn(),
}));
vi.mock("../net/public-json", () => ({
  fetchPublicJson: mocks.fetchPublicJson,
}));
vi.mock("../../db/repositories", () => ({ oauthRepository: mocks }));

import { allowsRedirect } from "../../routers/oauth/utils";
import {
  approveAuthorizationRequest,
  denyAuthorizationRequest,
  validateAuthorizationRequest,
} from "./authorization-request";
import {
  clearClientDocuments,
  clientFromDocument,
  clientOfDocument,
  documentTtlMs,
} from "./client-document";
import { ownClientDocument } from "./own-client-document";

const ID = "https://client.example/oauth/client.json";
const document = {
  client_id: ID,
  client_name: "Example client",
  redirect_uris: ["http://localhost/callback", "https://client.example/back"],
  token_endpoint_auth_method: "none",
};
const answer = (value: unknown, cacheControl?: string) => ({
  value,
  cacheControl,
});

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://metamcp.example/");
  vi.clearAllMocks();
  clearClientDocuments();
  mocks.fetchPublicJson.mockResolvedValue(answer(document));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("client documents", () => {
  it("describe a public client", () => {
    expect(clientFromDocument(ID, document)).toMatchObject({
      client_id: ID,
      client_secret: null,
      client_name: "Example client",
      token_endpoint_auth_method: "none",
      redirect_uris: document.redirect_uris,
    });
  });

  it.each<[string, unknown]>([
    ["is a list", [document]],
    ["is for another client", { ...document, client_id: `${ID}?` }],
    ["has no name", { ...document, client_name: undefined }],
    ["hides characters in its name", { ...document, client_name: "a\nb" }],
    ["contains a secret", { ...document, client_secret: "s" }],
    [
      "wants to authenticate with a key",
      { ...document, token_endpoint_auth_method: "private_key_jwt" },
    ],
    ["has no redirect", { ...document, redirect_uris: [] }],
    [
      "only has unusable redirects",
      { ...document, redirect_uris: ["app://x", "http://evil.example/#a"] },
    ],
    [
      "does not use the code flow",
      { ...document, grant_types: ["client_credentials"] },
    ],
  ])("are refused when the document %s", (_what, value) => {
    expect(() => clientFromDocument(ID, value)).toThrow("The document");
  });

  it.each([
    "https://client.example",
    "https://client.example/",
    "https://user:pass@client.example/a",
    "https://client.example/a#b",
    "https://client.example/a/../b",
    "https://client.example/./b",
    "https://metamcp.example",
  ])("are not looked for at %s", async (clientId) => {
    await expect(clientOfDocument(clientId)).rejects.toThrow(
      "not a valid address",
    );
    expect(mocks.fetchPublicJson).not.toHaveBeenCalled();
  });

  it("are kept for a while, failures are not", async () => {
    vi.useFakeTimers();
    mocks.fetchPublicJson.mockRejectedValueOnce(new Error("10.0.0.1 refused"));
    // Without the details of our network
    await expect(clientOfDocument(ID)).rejects.toThrow(
      /^The document of this client could not be read at client\.example$/,
    );
    await Promise.all([clientOfDocument(ID), clientOfDocument(ID)]);
    await clientOfDocument(ID);
    expect(mocks.fetchPublicJson).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(5 * 60_000 + 1);
    await clientOfDocument(ID);
    expect(mocks.fetchPublicJson).toHaveBeenCalledTimes(3);
  });

  it("follow the cache headers, within limits", () => {
    expect(documentTtlMs("public, max-age=600")).toBe(600_000);
    expect(documentTtlMs("max-age=0")).toBe(60_000);
    expect(documentTtlMs("no-store")).toBe(60_000);
    expect(documentTtlMs("max-age=31536000")).toBe(3_600_000);
  });
});

describe("authorization requests", () => {
  const request = {
    client_id: ID,
    redirect_uri: "http://localhost:51234/callback",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
    state: "xyz",
  };

  it("are accepted from a client that did not register", async () => {
    const validated = await validateAuthorizationRequest(request);
    expect(validated).toMatchObject({
      ok: true,
      client: { client_name: "Example client" },
    });
    expect(mocks.getClient).not.toHaveBeenCalled();
    // Nothing is stored before the user agrees
    expect(mocks.saveDocumentClient).not.toHaveBeenCalled();
    if (!validated.ok) return;

    const redirect = new URL(
      await approveAuthorizationRequest(
        validated.request,
        validated.client,
        "user-1",
      ),
    );
    expect(redirect.origin).toBe("http://localhost:51234");
    expect(redirect.searchParams.get("state")).toBe("xyz");
    expect(redirect.searchParams.get("iss")).toBe("https://metamcp.example");
    expect(mocks.saveDocumentClient.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.setAuthCode.mock.invocationCallOrder[0],
    );
    expect(
      new URL(denyAuthorizationRequest(validated.request)).searchParams.get(
        "iss",
      ),
    ).toBe("https://metamcp.example");
  });

  it("say why the document does not do", async () => {
    mocks.fetchPublicJson.mockResolvedValue(
      answer({ ...document, client_id: "x" }),
    );
    expect(await validateAuthorizationRequest(request)).toMatchObject({
      ok: false,
      error: "invalid_client",
      error_description: expect.stringContaining("names another client_id"),
    });
  });

  it("do not read documents when it is turned off", async () => {
    vi.stubEnv("OAUTH_CLIENT_ID_DOCUMENTS", "false");
    expect(await validateAuthorizationRequest(request)).toMatchObject({
      ok: false,
      error: "invalid_client",
    });
    expect(mocks.fetchPublicJson).not.toHaveBeenCalled();
  });
});

describe("redirect addresses", () => {
  it("may use any port of the user's computer, nothing else", () => {
    const registered = ["http://127.0.0.1/cb", "https://app.example/cb"];
    expect(allowsRedirect(registered, "http://127.0.0.1:9999/cb")).toBe(true);
    expect(allowsRedirect(registered, "https://app.example/cb")).toBe(true);
    for (const other of [
      "http://127.0.0.1:9999/other",
      "http://localhost:9999/cb",
      "https://127.0.0.1:9999/cb",
      "https://app.example:8443/cb",
      "http://127.0.0.1:9999/cb?x=1",
    ]) {
      expect(allowsRedirect(registered, other)).toBe(false);
    }
  });
});

describe("MetaMCP's own document", () => {
  it("is one it would accept itself", () => {
    vi.stubEnv("APP_URL", "https://metamcp.example");
    const own = ownClientDocument();
    const id = "https://metamcp.example/oauth/client-metadata.json";
    expect(clientFromDocument(id, own)).toMatchObject({
      client_id: id,
      redirect_uris: ["https://metamcp.example/fe-oauth/callback"],
    });
  });

  it("does not exist without https", () => {
    vi.stubEnv("APP_URL", "http://localhost:12008");
    expect(ownClientDocument()).toBeUndefined();
  });
});
