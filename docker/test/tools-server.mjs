/**
 * A STDIO MCP server for check-browser.mjs. What it offers can change
 * between two starts: NEW_TOOL adds one.
 */
import readline from "node:readline";

const tool = (name, description, readOnlyHint) => ({
  name,
  description,
  inputSchema: { type: "object", properties: { text: { type: "string" } } },
  annotations: { readOnlyHint },
});
const tools = [
  tool("echo", "Repeats a text", true),
  tool("shout", "Writes a text in capitals", false),
];
if (process.env.NEW_TOOL) {
  tools.push(tool(process.env.NEW_TOOL, "Arrived later", false));
}

const handlers = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: "tools", version: "1.0.0" },
  }),
  ping: () => ({}),
  "tools/list": () => ({ tools }),
  "tools/call": ({ arguments: { text = "" } = {} }) => ({
    content: [{ type: "text", text }],
  }),
};

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const handler = handlers[method];
  const answer = handler
    ? { result: handler(params) }
    : { error: { code: -32601, message: "Method not found" } };
  process.stdout.write(
    `${JSON.stringify({ jsonrpc: "2.0", id, ...answer })}\n`,
  );
});
