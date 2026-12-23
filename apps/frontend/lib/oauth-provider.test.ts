import type { OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ appUrl: "https://metamcp.example" }));
vi.mock("./env", () => ({ getAppUrl: () => env.appUrl }));
vi.mock("./trpc", () => ({ vanillaTrpcClient: {} }));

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
