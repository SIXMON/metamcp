import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ChangedTool, ToolDiff } from "@repo/zod-types";

/**
 * What changed between two lists of the tools of a server. Clients call tools
 * from what their definitions say: a release that rewords one can change what
 * a model does as much as one that changes the code.
 */

/** JSON with sorted keys: the order of keys means nothing. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : item,
  );
}

type JsonSchema = {
  type?: unknown;
  properties?: Record<string, JsonSchema | boolean>;
  required?: string[];
  enum?: unknown[];
  additionalProperties?: unknown;
};

const asTypes = (type: unknown): unknown[] | undefined =>
  type === undefined ? undefined : Array.isArray(type) ? type : [type];

/** Whether arguments the first schema accepts may be refused by the second. */
function narrowsInput(before: JsonSchema, after: JsonSchema): boolean {
  const wasRequired = new Set(before.required ?? []);
  if ((after.required ?? []).some((name) => !wasRequired.has(name))) {
    return true;
  }
  const properties = after.properties ?? {};
  for (const [name, previous] of Object.entries(before.properties ?? {})) {
    const next = properties[name];
    if (next === undefined) {
      // An argument that disappeared, unless anything goes
      return true;
    }
    if (typeof previous === "boolean" || typeof next === "boolean") {
      if (next === false) return true;
      continue;
    }
    const nextTypes = asTypes(next.type);
    if (
      nextTypes &&
      !(asTypes(previous.type) ?? ["any"]).every(
        (type) =>
          nextTypes.includes(type) ||
          (type === "integer" && nextTypes.includes("number")),
      )
    ) {
      return true;
    }
    if (next.enum) {
      const allowed = new Set(next.enum.map(canonical));
      if (
        !previous.enum ||
        previous.enum.some((item) => !allowed.has(canonical(item)))
      ) {
        return true;
      }
    }
    if (
      (previous.properties || next.properties) &&
      narrowsInput(previous, next)
    ) {
      return true;
    }
  }
  return false;
}

const COMPARED = [
  "title",
  "description",
  "inputSchema",
  "outputSchema",
  "annotations",
] as const;

export function diffTools(before: Tool[], after: Tool[]): ToolDiff {
  const previous = new Map(before.map((tool) => [tool.name, tool]));
  const next = new Map(after.map((tool) => [tool.name, tool]));

  const changed: ChangedTool[] = [];
  for (const [name, tool] of next) {
    const old = previous.get(name);
    if (!old) continue;
    const fields = COMPARED.filter(
      (field) =>
        canonical(old[field] ?? null) !== canonical(tool[field] ?? null),
    );
    if (fields.length > 0) {
      changed.push({
        name,
        fields: [...fields],
        breaking: narrowsInput(
          old.inputSchema as JsonSchema,
          tool.inputSchema as JsonSchema,
        ),
      });
    }
  }
  const sorted = (names: string[]) => names.sort((a, b) => a.localeCompare(b));
  return {
    added: sorted([...next.keys()].filter((name) => !previous.has(name))),
    removed: sorted([...previous.keys()].filter((name) => !next.has(name))),
    changed: changed.sort((a, b) => a.name.localeCompare(b.name)),
  };
}

const TOOLS_KEPT = 200;

/** A server can list any number of tools: the history keeps the first ones. */
export const capDiff = (diff: ToolDiff): ToolDiff => ({
  added: diff.added.slice(0, TOOLS_KEPT),
  removed: diff.removed.slice(0, TOOLS_KEPT),
  changed: diff.changed.slice(0, TOOLS_KEPT),
});

export const isEmptyDiff = (diff: ToolDiff): boolean =>
  diff.added.length + diff.removed.length + diff.changed.length === 0;

export const isBreakingDiff = (diff: ToolDiff): boolean =>
  diff.removed.length > 0 || diff.changed.some((tool) => tool.breaking);
