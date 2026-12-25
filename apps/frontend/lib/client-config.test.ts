import { describe, expect, it } from "vitest";

import {
  clientConfig,
  endpointUrls,
  KEY_PLACEHOLDER,
  MCP_CLIENTS,
} from "./client-config";

const withKey = {
  name: "dev",
  enable_api_key_auth: true,
  enable_oauth: false,
};
const withOauth = {
  ...withKey,
  enable_api_key_auth: false,
  enable_oauth: true,
};
const URL = "https://mcp.example.com/metamcp/dev/mcp";

describe("clientConfig", () => {
  it.each(MCP_CLIENTS)("gives %s the address and the key", (client) => {
    const { text } = clientConfig(
      client,
      withKey,
      "https://mcp.example.com/",
      "sk_mt_1",
    );
    expect(text).toContain(URL);
    expect(text).toContain("sk_mt_1");
    expect(text).not.toContain(KEY_PLACEHOLDER);
  });

  it.each(MCP_CLIENTS)("lets %s sign in when there is no key", (client) => {
    const { text } = clientConfig(client, withOauth, "https://mcp.example.com");
    expect(text).toContain(URL);
    expect(text).not.toMatch(/Authorization|API_ACCESS_TOKEN|YOUR_API_KEY/);
  });

  it("writes files that can be read back", () => {
    for (const client of ["claude-desktop", "cursor", "vscode"] as const) {
      expect(() =>
        JSON.parse(clientConfig(client, withKey, "http://localhost").text),
      ).not.toThrow();
    }
  });

  it("quotes what it puts in a command", () => {
    expect(
      clientConfig("claude-code", withKey, "http://localhost", "a'b").text,
    ).toBe(
      "claude mcp add --transport http dev 'http://localhost/metamcp/dev/mcp' \\\n" +
        "  --header 'Authorization: Bearer a'\\''b'",
    );
  });
});

it("knows the addresses of an endpoint", () => {
  expect(endpointUrls("https://mcp.example.com", "dev")).toEqual({
    http: URL,
    sse: "https://mcp.example.com/metamcp/dev/sse",
    openApi: "https://mcp.example.com/metamcp/dev/api",
    openApiSchema: "https://mcp.example.com/metamcp/dev/api/openapi.json",
  });
});
