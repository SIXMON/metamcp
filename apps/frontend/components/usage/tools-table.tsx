"use client";

import { ArrowDown, CircleAlert } from "lucide-react";
import { useId, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { useTranslations } from "@/hooks/useTranslations";
import { relativeTime } from "@/lib/relative-time";
import {
  errorRate,
  formatDuration,
  formatRate,
  nextSort,
  sortTools,
  TOOL_COLUMNS,
  type ToolColumn,
  type ToolSort,
  type ToolUsage,
} from "@/lib/usage";
import { cn } from "@/lib/utils";

const SHOWN = 15;
const COLUMNS = Object.keys(TOOL_COLUMNS) as ToolColumn[];

/** Every tool that was called, to find the slow and the failing ones. */
export function ToolsTable({ tools }: { tools: ToolUsage[] }) {
  const { t, locale } = useTranslations();
  const titleId = useId();
  const [sort, setSort] = useState<ToolSort>({
    column: "calls",
    ascending: false,
  });
  const [showAll, setShowAll] = useState(false);
  const [announced, setAnnounced] = useState("");

  const sorted = useMemo(
    () => sortTools(tools, sort, locale),
    [tools, sort, locale],
  );
  const shown = showAll ? sorted : sorted.slice(0, SHOWN);
  const number = new Intl.NumberFormat(locale);
  const cell = "px-3 py-2 text-right whitespace-nowrap";

  const sortBy = (column: ToolColumn) => {
    const next = nextSort(sort, column);
    setSort(next);
    setAnnounced(
      t(next.ascending ? "usage:tools.ascending" : "usage:tools.descending", {
        column: t(`usage:tools.columns.${column}`),
      }),
    );
  };

  return (
    <section aria-labelledby={titleId} className="space-y-3">
      <h2 id={titleId} className="text-lg font-semibold">
        {t("usage:tools.title")}
      </h2>
      <div
        role="region"
        aria-labelledby={titleId}
        tabIndex={0}
        className="overflow-x-auto rounded-xl border outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <table className="w-full min-w-2xl text-sm tabular-nums">
          <caption className="sr-only">{t("usage:tools.title")}</caption>
          <thead className="border-b text-muted-foreground">
            <tr>
              {COLUMNS.map((column) => (
                <th
                  key={column}
                  scope="col"
                  aria-sort={
                    sort.column === column
                      ? sort.ascending
                        ? "ascending"
                        : "descending"
                      : undefined
                  }
                  className="group p-0 font-medium"
                >
                  <button
                    type="button"
                    aria-description={t("usage:tools.sortable")}
                    onClick={() => sortBy(column)}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-1 px-3 py-2.5 whitespace-nowrap outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset",
                      "group-aria-[sort=ascending]:text-foreground group-aria-[sort=descending]:text-foreground",
                      column !== "tool" && "flex-row-reverse",
                    )}
                  >
                    {t(`usage:tools.columns.${column}`)}
                    <ArrowDown
                      aria-hidden
                      className="size-3.5 opacity-0 transition-transform group-hover:opacity-40 group-aria-[sort=ascending]:rotate-180 group-aria-[sort=ascending]:opacity-100 group-aria-[sort=descending]:opacity-100 motion-reduce:transition-none"
                    />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((tool) => (
              <tr
                key={`${tool.serverUuid ?? tool.serverName}/${tool.toolName}`}
                className="hover:bg-muted/50"
              >
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  <span className="font-mono text-xs font-medium break-all">
                    {tool.toolName}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {tool.serverName ?? t("usage:tools.unknownServer")}
                  </span>
                </th>
                <td className={cell}>{number.format(tool.calls)}</td>
                <td className={cell}>
                  {tool.errors === 0 ? (
                    <span className="text-muted-foreground">0</span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <CircleAlert
                        aria-hidden
                        className="size-3.5 text-tone-danger"
                      />
                      {number.format(tool.errors)}
                      <span className="text-muted-foreground">
                        {formatRate(errorRate(tool), locale)}
                      </span>
                    </span>
                  )}
                </td>
                <td className={cell}>
                  {formatDuration(tool.medianMs, locale)}
                </td>
                <td className={cell}>{formatDuration(tool.p95Ms, locale)}</td>
                <td className={cn(cell, "text-muted-foreground")}>
                  {relativeTime(tool.lastCalledAt, locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p role="status" className="sr-only">
        {announced}
      </p>
      {sorted.length > SHOWN && (
        <Button
          variant="outline"
          size="sm"
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
        >
          {showAll
            ? t("usage:tools.showLess")
            : t("usage:tools.showAll", { total: sorted.length })}
        </Button>
      )}
    </section>
  );
}
