import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it, vi } from "vitest";

import mcpProxy from "./mcp-proxy";

const request = (id: number, method: string): JSONRPCMessage => ({
  jsonrpc: "2.0",
  id,
  method,
});

/** A client and a server on both sides of the proxy. */
async function connected() {
  const [client, transportToClient] = InMemoryTransport.createLinkedPair();
  const [server, transportToServer] = InMemoryTransport.createLinkedPair();
  const received: JSONRPCMessage[] = [];
  const closed = new Promise<void>((resolve) => {
    client.onclose = resolve;
  });
  client.onmessage = (message) => received.push(message);
  const onCleanup = vi.fn();
  mcpProxy({ transportToClient, transportToServer, onCleanup });
  await Promise.all(
    [client, transportToClient, server, transportToServer].map((side) =>
      side.start(),
    ),
  );
  return { client, server, received, closed, onCleanup };
}

describe("A server that stops", () => {
  it("leaves no request without an answer", async () => {
    const { client, server, received, closed, onCleanup } = await connected();
    await client.send(request(1, "initialize"));
    await server.send({ jsonrpc: "2.0", id: 1, result: {} });
    await client.send(request(2, "tools/list"));
    await server.close();
    await closed;

    expect(received).toEqual([
      { jsonrpc: "2.0", id: 1, result: {} },
      {
        jsonrpc: "2.0",
        id: 2,
        error: {
          code: -32000,
          message: "The MCP server closed the connection",
        },
      },
    ]);
    await vi.waitFor(() => expect(onCleanup).toHaveBeenCalledOnce());
  });
});
