import { ToolSchema } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { reasonOf } from "./failure-reason";

describe("why a trial failed", () => {
  it("sums up an answer that is not valid MCP", () => {
    // What @modelcontextprotocol/server-filesystem 2025.3.28 answers
    const tools = Array.from({ length: 5 }, () => ({
      name: "read_file",
      inputSchema: { $schema: "http://json-schema.org/draft-07/schema#" },
    }));
    const { error } = z.object({ tools: z.array(ToolSchema) }).safeParse({
      tools,
    });
    const lines = reasonOf(error).split("\n");
    expect(lines).toHaveLength(5);
    expect(lines[1]).toContain("tools.0.inputSchema.type: ");
    expect(lines[4]).toBe("... and 2 more");
  });

  it("keeps the message of other errors", () => {
    expect(reasonOf(new Error("Connection closed"))).toBe("Connection closed");
    expect(reasonOf("gone")).toBe("gone");
  });

  it("tells what is behind a failed request", () => {
    const failed = (cause: unknown) =>
      reasonOf(new TypeError("fetch failed", { cause }));
    expect(failed(new Error("getaddrinfo ENOTFOUND nowhere.test"))).toBe(
      "fetch failed: getaddrinfo ENOTFOUND nowhere.test",
    );
    expect(
      failed(Object.assign(new AggregateError([]), { code: "ECONNREFUSED" })),
    ).toBe("fetch failed: ECONNREFUSED");
    expect(failed(undefined)).toBe("fetch failed");
  });
});
