import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";

import {
  CALL_TOOL,
  SEARCH_TOOL,
  searchResult,
  searchTools,
  targetOf,
  toolSearchTools,
} from "./tool-search";

const tool = (
  name: string,
  description: string,
  properties: Record<string, object> = {},
): Tool => ({
  name,
  description,
  inputSchema: { type: "object", properties },
});

const tools = [
  tool("github__create_issue", "Open a new issue in a repository"),
  tool("github__list_issues", "List the issues of a repository"),
  tool("github__get_file", "Read a file of a repository"),
  tool("calendar__createEvent", "Add an event to the calendar", {
    attendees: { type: "array", description: "People to invite" },
  }),
  tool("files__read", "Lit un fichier du dossier partagé"),
];
const names = (query: string) =>
  searchTools(tools, query).map(({ name }) => name);
const call = (args: Record<string, unknown>) => ({
  method: "tools/call" as const,
  params: { name: CALL_TOOL, arguments: args, _meta: { progressToken: 1 } },
});

describe("tool search", () => {
  it("puts the tool that does what was asked first", () => {
    expect(names("create an issue")[0]).toBe("github__create_issue");
    expect(names("create event")[0]).toBe("calendar__createEvent");
    expect(names("invite people")).toEqual(["calendar__createEvent"]);
    expect(names("partage")).toEqual(["files__read"]);
  });

  it("finds a tool by its name, and those of a server", () => {
    expect(names("files__read")[0]).toBe("files__read");
    expect(names("github")).toHaveLength(3);
    expect(names("weather")).toEqual([]);
    expect(names("  ")).toEqual([]);
  });

  it("gives what is needed to call the tools it found", () => {
    const { content } = searchResult(tools, { query: "repository", limit: 2 });
    const [text] = content;
    const answer = JSON.parse(text.type === "text" ? text.text : "");
    expect(answer.tools).toHaveLength(2);
    expect(answer.tools[0]).toMatchObject({ inputSchema: { type: "object" } });
    expect(answer.moreMatches).toBe(1);
  });

  it("tells what there is when nothing matches", () => {
    expect(searchResult(tools, { query: "weather" }).content).toMatchObject([
      { text: expect.stringContaining("files__read") },
    ]);
  });

  it("describes the tools it stands for", () => {
    const shown = toolSearchTools(tools);
    expect(shown.map(({ name }) => name)).toEqual([SEARCH_TOOL, CALL_TOOL]);
    expect(shown[0].description).toContain(
      "github (3), calendar (1), files (1)",
    );
  });

  it("turns a call into the call of the tool", () => {
    expect(
      targetOf(call({ name: "files__read", arguments: { a: 1 } })),
    ).toEqual({
      request: {
        method: "tools/call",
        params: {
          name: "files__read",
          arguments: { a: 1 },
          _meta: { progressToken: 1 },
        },
      },
    });
    expect(
      targetOf(call({ name: "files__read", arguments: '{"a":1}' })),
    ).toMatchObject({ request: { params: { arguments: { a: 1 } } } });
  });

  it.each([
    { name: CALL_TOOL, arguments: {} },
    { name: SEARCH_TOOL },
    { arguments: {} },
    { name: "files__read", arguments: "nothing" },
    { name: "files__read", arguments: [1] },
  ])("refuses a call that means nothing: %j", (args) => {
    expect(targetOf(call(args))).toMatchObject({ refusal: { isError: true } });
  });
});
