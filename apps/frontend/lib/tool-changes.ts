import type { ToolDefinition } from "@repo/zod-types";

/** What a server changed in a tool since someone accepted it. */
export interface ToolChanges {
  description?: { before: string; after: string };
  parameters: ParameterChange[];
  /** Something else in the schema: shown whole rather than explained */
  otherSchema: boolean;
}

export interface ParameterChange {
  name: string;
  /** Its JSON schema; undefined when the tool did not, or no longer, have it */
  before?: string;
  after?: string;
}

/** The same text for the same content, whatever the order of the keys. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : inner,
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Each parameter with whether it is required, and the rest of the schema. */
function partsOf(schema: Record<string, unknown>) {
  const { properties, required, ...rest } = schema;
  const needed = Array.isArray(required) ? required : [];
  const parameters = new Map(
    Object.entries(isRecord(properties) ? properties : {}).map(
      ([name, definition]) => [
        name,
        stable(
          isRecord(definition) && needed.includes(name)
            ? { ...definition, required: true }
            : definition,
        ),
      ],
    ),
  );
  return { parameters, rest: stable(rest) };
}

export function toolChanges(
  accepted: ToolDefinition,
  current: ToolDefinition,
): ToolChanges {
  const before = partsOf(accepted.toolSchema);
  const after = partsOf(current.toolSchema);
  const names = new Set([
    ...before.parameters.keys(),
    ...after.parameters.keys(),
  ]);
  const descriptions = {
    before: accepted.description ?? "",
    after: current.description ?? "",
  };
  return {
    description:
      descriptions.before === descriptions.after ? undefined : descriptions,
    parameters: [...names]
      .map((name) => ({
        name,
        before: before.parameters.get(name),
        after: after.parameters.get(name),
      }))
      .filter((parameter) => parameter.before !== parameter.after),
    otherSchema: before.rest !== after.rest,
  };
}
