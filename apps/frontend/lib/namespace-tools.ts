import type { NamespaceTool } from "@repo/zod-types";

type Hints = Pick<NamespaceTool, "annotations" | "overrideAnnotations">;

/** What a client is told about a tool: the hints of the namespace win. */
export const readsOnly = (tool: Hints): boolean =>
  (tool.overrideAnnotations?.readOnlyHint ?? tool.annotations?.readOnlyHint) ===
  true;

export const isCustomized = (tool: NamespaceTool): boolean =>
  !!tool.overrideName ||
  tool.overrideTitle != null ||
  tool.overrideDescription != null ||
  Object.keys(tool.overrideAnnotations ?? {}).length > 0;

export interface ToolParameter {
  name: string;
  type: string;
  description?: string;
  required: boolean;
}

export function parametersOf(
  tool: Pick<NamespaceTool, "toolSchema">,
): ToolParameter[] {
  return Object.entries(tool.toolSchema.properties ?? {}).map(
    ([name, value]: [string, { type?: unknown; description?: unknown }]) => ({
      name,
      type: [value?.type ?? "any"].flat().join(" | "),
      description:
        typeof value?.description === "string" ? value.description : undefined,
      required: tool.toolSchema.required?.includes(name) ?? false,
    }),
  );
}

/**
 * The hints written in a form; undefined when they are not a JSON object.
 * An empty text is no hint.
 */
export function parseHints(text: string): Record<string, unknown> | undefined {
  if (!text.trim()) return {};
  try {
    const hints: unknown = JSON.parse(text);
    return hints && typeof hints === "object" && !Array.isArray(hints)
      ? (hints as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export const formatHints = (hints?: Record<string, unknown> | null): string =>
  hints && Object.keys(hints).length > 0 ? JSON.stringify(hints, null, 2) : "";
