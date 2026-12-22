import { describe, expect, it } from "vitest";

import {
  ssoAccountId,
  ssoCallbackUrl,
  toCurrentCallbackPath,
} from "./sso-compat";

describe("ssoCallbackUrl", () => {
  it("is the address of earlier versions", () => {
    const expected = "https://mcp.example.com/api/auth/oauth2/callback/oidc";
    expect(ssoCallbackUrl("https://mcp.example.com", "oidc")).toBe(expected);
    expect(ssoCallbackUrl("https://mcp.example.com/", "oidc")).toBe(expected);
  });
});

describe("toCurrentCallbackPath", () => {
  it("only rewrites the former callback", () => {
    expect(toCurrentCallbackPath("/api/auth/oauth2/callback/oidc")).toBe(
      "/api/auth/callback/oidc",
    );
    for (const path of [
      "/api/auth/callback/oidc",
      "/api/auth/sign-in/social",
      "/api/auth/oauth2/other",
      "/x/api/auth/oauth2/callback/oidc",
    ]) {
      expect(toCurrentCallbackPath(path)).toBe(path);
    }
  });
});

describe("ssoAccountId", () => {
  it("prefers the provider's id, then the subject", () => {
    expect(ssoAccountId({ id: 42, sub: "s" })).toBe("42");
    expect(ssoAccountId({ id: 0, sub: "s" })).toBe("0");
    expect(ssoAccountId({ id: "", sub: "s" })).toBe("s");
    expect(ssoAccountId({ id: null, sub: "s" })).toBe("s");
  });

  it("is empty without either, which better-auth refuses", () => {
    expect(ssoAccountId({ email: "a@example.com" })).toBe("");
  });
});
