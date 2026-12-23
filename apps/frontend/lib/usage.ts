import type { RouterOutputs } from "@/lib/trpc";

/** Dates are strings here. */
export type Usage = RouterOutputs["frontend"]["mcpRequestAuditLogs"]["usage"];
export type ToolUsage = Usage["tools"][number];
export type UnusedToolsOfNamespace = Usage["unused"][number];

/** Round values to draw lines at, from 0 to at least `max`; whole numbers. */
export function axisTicks(max: number): number[] {
  const rough = Math.max(max, 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(
    1,
    [1, 2, 5, 10].find((factor) => factor * magnitude >= rough)! * magnitude,
  );
  const count = Math.ceil(Math.max(max, 1) / step);
  return Array.from({ length: count + 1 }, (_, index) => index * step);
}

/** "85 ms", "1.2 s", "3 min": what fits next to a name. */
export function formatDuration(
  milliseconds: number | null,
  locale: string,
): string {
  if (milliseconds === null) return "—";
  const [value, unit, digits] =
    milliseconds < 999.5
      ? ([milliseconds, "millisecond", 0] as const)
      : milliseconds < 59_950
        ? ([milliseconds / 1000, "second", 1] as const)
        : ([milliseconds / 60_000, "minute", 1] as const);
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    maximumFractionDigits: digits,
  }).format(value);
}

export const errorRate = ({
  calls,
  errors,
}: {
  calls: number;
  errors: number;
}): number => (calls === 0 ? 0 : errors / calls);

export function formatRate(rate: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: rate > 0 && rate < 0.1 ? 1 : 0,
  }).format(rate);
}

export const TOOL_COLUMNS = {
  tool: null,
  calls: (tool) => tool.calls,
  errors: errorRate,
  median: (tool) => tool.medianMs ?? 0,
  p95: (tool) => tool.p95Ms ?? 0,
  lastCalled: (tool) => new Date(tool.lastCalledAt).getTime(),
} satisfies Record<string, ((tool: ToolUsage) => number) | null>;

export type ToolColumn = keyof typeof TOOL_COLUMNS;
export type ToolSort = { column: ToolColumn; ascending: boolean };

/** The same column the other way; another one with its largest first. */
export const nextSort = (current: ToolSort, column: ToolColumn): ToolSort => ({
  column,
  ascending: current.column === column ? !current.ascending : column === "tool",
});

export function sortTools(
  tools: ToolUsage[],
  { column, ascending }: ToolSort,
  locale: string,
): ToolUsage[] {
  const collator = new Intl.Collator(locale, {
    numeric: true,
    sensitivity: "base",
  });
  const value: ((tool: ToolUsage) => number) | null = TOOL_COLUMNS[column];
  const compare = value
    ? (a: ToolUsage, b: ToolUsage) => value(a) - value(b)
    : (a: ToolUsage, b: ToolUsage) => collator.compare(a.toolName, b.toolName);
  return [...tools].sort((a, b) => (ascending ? 1 : -1) * compare(a, b));
}
