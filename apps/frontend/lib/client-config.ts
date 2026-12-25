import type { Endpoint } from "@repo/zod-types";

/** The MCP clients MetaMCP writes a configuration for. */
export const MCP_CLIENTS = [
  "claude-code",
  "claude-desktop",
  "cursor",
  "vscode",
  "other",
] as const;
export type McpClientName = (typeof MCP_CLIENTS)[number];

/** Stands for an API key, which is only shown when it is created. */
export const KEY_PLACEHOLDER = "YOUR_API_KEY";

type Access = Pick<Endpoint, "name" | "enable_api_key_auth" | "enable_oauth">;

export const endpointUrls = (appUrl: string, name: string) => {
  const base = `${appUrl.replace(/\/+$/, "")}/metamcp/${name}`;
  return {
    http: `${base}/mcp`,
    sse: `${base}/sse`,
    openApi: `${base}/api`,
    openApiSchema: `${base}/api/openapi.json`,
  };
};

export interface ClientConfig {
  /** Where the text goes: a command to run, or a file to edit */
  kind: "command" | "file" | "values";
  /** The file, for kind "file" */
  file?: string;
  text: string;
  language: "bash" | "json";
}

const json = (value: unknown): string => JSON.stringify(value, null, 2);

/** For a shell: the key and the address come from someone's settings. */
const quoted = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

/**
 * What to give a client to connect it to an endpoint. Without a key, the
 * client signs in by itself (OAuth) or the endpoint is open to all.
 */
export function clientConfig(
  client: McpClientName,
  endpoint: Access,
  appUrl: string,
  apiKey: string = KEY_PLACEHOLDER,
): ClientConfig {
  const url = endpointUrls(appUrl, endpoint.name).http;
  const { name } = endpoint;
  const headers = endpoint.enable_api_key_auth
    ? { Authorization: `Bearer ${apiKey}` }
    : undefined;

  switch (client) {
    case "claude-code":
      return {
        kind: "command",
        language: "bash",
        text: [
          `claude mcp add --transport http ${name} ${quoted(url)}`,
          ...(headers
            ? [
                `  --header ${quoted(`Authorization: ${headers.Authorization}`)}`,
              ]
            : []),
        ].join(" \\\n"),
      };
    case "claude-desktop":
      // Its configuration file only starts local programs
      return {
        kind: "file",
        file: "claude_desktop_config.json",
        language: "json",
        text: json({
          mcpServers: {
            [name]: headers
              ? {
                  command: "uvx",
                  args: ["mcp-proxy", "--transport", "streamablehttp", url],
                  env: { API_ACCESS_TOKEN: apiKey },
                }
              : { command: "npx", args: ["-y", "mcp-remote", url] },
          },
        }),
      };
    case "cursor":
      return {
        kind: "file",
        file: "~/.cursor/mcp.json",
        language: "json",
        text: json({ mcpServers: { [name]: { url, headers } } }),
      };
    case "vscode":
      return {
        kind: "file",
        file: ".vscode/mcp.json",
        language: "json",
        text: json({ servers: { [name]: { type: "http", url, headers } } }),
      };
    case "other":
      return {
        kind: "values",
        language: "bash",
        text: [
          url,
          ...(headers ? [`Authorization: ${headers.Authorization}`] : []),
        ].join("\n"),
      };
  }
}
