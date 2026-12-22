import { BulkImportMcpServersRequestSchema } from "@repo/zod-types";
import { describe, expect, it } from "vitest";

const parse = (server: Record<string, unknown>) =>
  BulkImportMcpServersRequestSchema.safeParse({ mcpServers: { server } });

describe("import of MCP servers", () => {
  it("takes a server with only a URL as a remote one", () => {
    const result = parse({ url: "https://mcp.example.com/mcp" });
    expect(result.data?.mcpServers.server.type).toBe("STREAMABLE_HTTP");
  });

  it("takes a server with a command as a local one", () => {
    const result = parse({ command: "npx", args: ["-y", "some-mcp"] });
    expect(result.data?.mcpServers.server.type).toBe("STDIO");
  });

  it("refuses servers that could not run", () => {
    expect(parse({}).success).toBe(false);
    expect(parse({ type: "stdio", args: ["x"] }).success).toBe(false);
    expect(parse({ type: "sse" }).success).toBe(false);
    expect(parse({ type: "http", url: "not a url" }).success).toBe(false);
  });

  it("keeps the credentials of an export", () => {
    const exported = {
      type: "SSE",
      url: "https://mcp.example.com/sse",
      bearerToken: "token",
      headers: { "X-Key": "k" },
      forward_headers: { "x-user": "X-User" },
    };
    expect(parse(exported).data?.mcpServers.server).toEqual(exported);
  });
});
