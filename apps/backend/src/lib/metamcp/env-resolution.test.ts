import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/utils/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../db/repositories/oauth-sessions.repo", () => ({
  oauthSessionsRepository: {},
}));

import { isPrivateEnvVar, resolveEnvVariables } from "./utils";

describe("resolveEnvVariables", () => {
  beforeEach(() => {
    vi.stubEnv("GITHUB_TOKEN_FOR_MCP", "value-for-the-server");
    vi.stubEnv("BETTER_AUTH_SECRET", "metamcp-own-secret");
    vi.stubEnv("SECRETS_ENCRYPTION_KEY", "metamcp-own-key");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("resolves placeholders and keeps plain values", () => {
    expect(
      resolveEnvVariables({
        TOKEN: "${GITHUB_TOKEN_FOR_MCP}",
        PLAIN: "x",
        MISSING: "${NOT_SET_ANYWHERE}",
      }),
    ).toEqual({
      TOKEN: "value-for-the-server",
      PLAIN: "x",
      MISSING: "${NOT_SET_ANYWHERE}",
    });
  });

  it("never gives MetaMCP's own secrets to a server", () => {
    expect(
      resolveEnvVariables({
        A: "${BETTER_AUTH_SECRET}",
        B: "${SECRETS_ENCRYPTION_KEY}",
        C: "ok",
      }),
    ).toEqual({ C: "ok" });
  });

  it("only withholds the variables that hold MetaMCP's secrets", () => {
    for (const name of [
      "DATABASE_URL",
      "POSTGRES_PASSWORD",
      "OIDC_CLIENT_SECRET",
      "BOOTSTRAP_USER_PASSWORD",
      "SECRETS_ENCRYPTION_KEY_PREVIOUS",
      "OPENBAO_TOKEN",
      "OPENBAO_SECRET_ID_FILE",
    ]) {
      expect(isPrivateEnvVar(name), name).toBe(true);
    }
    for (const name of ["POSTGRES_URL", "MY_DATABASE_URL", "VAULT_ADDR"]) {
      expect(isPrivateEnvVar(name), name).toBe(false);
    }
  });
});
