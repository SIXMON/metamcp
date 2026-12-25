import type {
  CallToolRequest,
  CallToolResult,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";

import { parseToolName } from "./tool-name-parser";

/**
 * An endpoint can show two tools instead of all those of its namespace: one
 * that finds tools, one that calls them. A model then reads the few
 * descriptions it asked for instead of hundreds.
 *
 * A call made this way is a call to the tool itself: same access rules, same
 * audit logs.
 */

export const SEARCH_TOOL = "search_tools";
export const CALL_TOOL = "call_tool";

const DEFAULT_RESULTS = 10;
const MAX_RESULTS = 30;
/** Without a match, the names alone tell what there is. */
const MAX_NAMES = 200;

/** Words of a text: "getUser_byID" gives "get", "user", "by", "id". */
function wordsOf(text: string): string[] {
  return (
    text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, "$1 $2")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

type Field = { words: string[]; weight: number };

function fieldsOf(tool: Tool): Field[] {
  const parameters = Object.entries(tool.inputSchema.properties ?? {}).flatMap(
    ([name, schema]) => [
      name,
      String((schema as { description?: unknown }).description ?? ""),
    ],
  );
  return [
    { words: wordsOf(tool.name), weight: 4 },
    { words: wordsOf(tool.title ?? tool.annotations?.title ?? ""), weight: 3 },
    { words: wordsOf(tool.description ?? ""), weight: 2 },
    { words: wordsOf(parameters.join(" ")), weight: 1 },
  ];
}

/** Whole words count most, then beginnings: "issue" finds "issues". */
function matchOf(term: string, words: string[]): number {
  if (words.includes(term)) return 1;
  if (term.length < 3) return 0;
  return words.some(
    (word) =>
      word.startsWith(term) || (word.length >= 3 && term.startsWith(word)),
  )
    ? 0.6
    : 0;
}

/** The tools that match `query`, best first. */
export function searchTools(tools: Tool[], query: string): Tool[] {
  const terms = [...new Set(wordsOf(query))];
  if (terms.length === 0) return [];
  const documents = tools.map((tool) => ({ tool, fields: fieldsOf(tool) }));

  // A word that many tools have says little about which one is wanted
  const scoreOf = new Map(documents.map(({ tool }) => [tool, 0]));
  for (const term of terms) {
    const hits = documents.flatMap(({ tool, fields }) => {
      const best = Math.max(
        ...fields.map(({ words, weight }) => weight * matchOf(term, words)),
      );
      return best > 0 ? [{ tool, best }] : [];
    });
    const rarity = Math.log(1 + tools.length / (hits.length || 1));
    for (const { tool, best } of hits) {
      scoreOf.set(tool, (scoreOf.get(tool) ?? 0) + best * rarity);
    }
  }
  const exact = query.trim();
  return documents
    .map(({ tool }) => ({
      tool,
      score: tool.name === exact ? Infinity : (scoreOf.get(tool) ?? 0),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
    .map(({ tool }) => tool);
}

/** "files (12 tools), github (40 tools)" */
function contentsOf(tools: Tool[]): string {
  const counts = new Map<string, number>();
  for (const { name } of tools) {
    const server = parseToolName(name)?.serverName ?? name;
    counts.set(server, (counts.get(server) ?? 0) + 1);
  }
  return (
    [...counts].map(([server, count]) => `${server} (${count})`).join(", ") ||
    "none"
  );
}

/** What the endpoint shows instead of `tools`. */
export function toolSearchTools(tools: Tool[]): Tool[] {
  return [
    {
      name: SEARCH_TOOL,
      title: "Search tools",
      description: `Finds tools by what they do. ${tools.length} tools are available through ${CALL_TOOL}, by server: ${contentsOf(tools)}. Search before telling the user that something cannot be done. Returns the name, the description and the arguments of the tools that match.`,
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              'Words that describe the task, such as "create issue", or the name of a server or tool',
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: MAX_RESULTS,
            description: `How many tools to return (${DEFAULT_RESULTS} by default)`,
          },
        },
        required: ["query"],
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    {
      name: CALL_TOOL,
      title: "Call a tool",
      description: `Calls a tool found with ${SEARCH_TOOL}, and returns its result.`,
      inputSchema: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: `The exact name ${SEARCH_TOOL} gave`,
          },
          arguments: {
            type: "object",
            description: "The arguments of the tool, as its inputSchema says",
            additionalProperties: true,
          },
        },
        required: ["name"],
      },
    },
  ];
}

const textResult = (text: string, isError = false): CallToolResult => ({
  content: [{ type: "text", text }],
  ...(isError ? { isError } : {}),
});

/** The answer of the search tool. */
export function searchResult(
  tools: Tool[],
  args: Record<string, unknown> | undefined,
): CallToolResult {
  const query = typeof args?.query === "string" ? args.query : "";
  const limit = Math.min(
    Math.max(Math.trunc(Number(args?.limit)) || DEFAULT_RESULTS, 1),
    MAX_RESULTS,
  );
  const found = searchTools(tools, query);
  if (found.length === 0) {
    const names = tools.slice(0, MAX_NAMES).map(({ name }) => name);
    return textResult(
      `No tool matches "${query}". Search again with other words. ${
        names.length < tools.length
          ? `The first ${MAX_NAMES} tools`
          : "The tools"
      }: ${names.join(", ") || "none"}`,
    );
  }
  return textResult(
    JSON.stringify({
      tools: found
        .slice(0, limit)
        .map(({ name, title, description, inputSchema }) => ({
          name,
          title,
          description,
          inputSchema,
        })),
      ...(found.length > limit ? { moreMatches: found.length - limit } : {}),
    }),
  );
}

/** The call that a call to CALL_TOOL stands for, or why there is none. */
export function targetOf(
  request: CallToolRequest,
): { request: CallToolRequest } | { refusal: CallToolResult } {
  const { name, arguments: given } = request.params.arguments ?? {};
  const refuse = (message: string) => ({ refusal: textResult(message, true) });
  if (typeof name !== "string" || name === CALL_TOOL || name === SEARCH_TOOL) {
    return refuse(`"name" must be the name of a tool ${SEARCH_TOOL} found.`);
  }
  let args: unknown = given ?? {};
  if (typeof args === "string") {
    // Models happen to write them as text
    try {
      args = JSON.parse(args);
    } catch {
      return refuse('"arguments" must be an object.');
    }
  }
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return refuse('"arguments" must be an object.');
  }
  return {
    request: {
      ...request,
      params: {
        ...request.params,
        name,
        arguments: args as Record<string, unknown>,
      },
    },
  };
}
