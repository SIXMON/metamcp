// A local MCP server that only speaks the 2026-07-28 protocol.
import { Server } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

serveStdio(
  () => {
    const server = new Server(
      { name: "modern-stdio", version: "3.1.4" },
      { capabilities: { tools: {} } },
    );
    server.setRequestHandler("tools/list", async () => ({
      tools: [{ name: "pid", inputSchema: { type: "object" } }],
    }));
    server.setRequestHandler("tools/call", async () => ({
      content: [{ type: "text", text: String(process.pid) }],
    }));
    return server;
  },
  { legacy: "reject" },
);
