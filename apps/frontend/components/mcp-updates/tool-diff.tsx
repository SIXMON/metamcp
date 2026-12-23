"use client";

import { Minus, PencilLine, Plus, TriangleAlert } from "lucide-react";

import { useTranslations } from "@/hooks/useTranslations";
import type { VersionEvent } from "@/lib/server-versions";
import { cn } from "@/lib/utils";

type ToolDiff = NonNullable<VersionEvent["toolDiff"]>;

const isEmpty = (diff: ToolDiff) =>
  diff.added.length + diff.removed.length + diff.changed.length === 0;

/** Whether calls that work today may fail with it. */
export const isBreaking = (diff: ToolDiff) =>
  diff.removed.length > 0 || diff.changed.some(({ breaking }) => breaking);

const GROUPS = [
  { kind: "removed", icon: Minus, tone: "text-tone-danger" },
  { kind: "changed", icon: PencilLine, tone: "text-tone-admin" },
  { kind: "added", icon: Plus, tone: "text-tone-sso" },
] as const;

/** What another version does to the tools, the losses first. */
export function ToolDiffView({ diff }: { diff: ToolDiff }) {
  const { t } = useTranslations();
  if (isEmpty(diff)) {
    return <p className="text-sm">{t("updates:diff.same")}</p>;
  }
  const tools = {
    added: diff.added.map((name) => ({ name, fields: [], breaking: false })),
    removed: diff.removed.map((name) => ({
      name,
      fields: [],
      breaking: false,
    })),
    changed: diff.changed,
  };

  return (
    <div className="space-y-3">
      {GROUPS.filter(({ kind }) => tools[kind].length > 0).map(
        ({ kind, icon: Icon, tone }) => (
          <section key={kind} className="space-y-1">
            <h4
              className={cn(
                "flex items-center gap-1.5 text-xs font-semibold",
                tone,
              )}
            >
              <Icon className="size-3.5" aria-hidden />
              {t(`updates:diff.${kind}`)}
              <span className="tabular-nums">{tools[kind].length}</span>
            </h4>
            <ul className="space-y-1 pl-5 text-sm">
              {tools[kind].map(({ name, fields, breaking }) => (
                <li
                  key={name}
                  className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
                >
                  <code className="break-all font-mono text-[13px]">
                    {name}
                  </code>
                  {fields.length > 0 && (
                    <span className="text-xs text-muted-foreground">
                      {fields
                        .map((field) => {
                          const key = `updates:diff.fields.${field}`;
                          const label = t(key);
                          return label === key ? field : label;
                        })
                        .join(", ")}
                    </span>
                  )}
                  {breaking && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-tone-danger">
                      <TriangleAlert className="size-3" aria-hidden />
                      {t("updates:diff.breaking")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ),
      )}
    </div>
  );
}

/** The same in a box that scrolls: what surrounds it stays in view. */
export function ToolDiffBox({ diff }: { diff: ToolDiff }) {
  const { t } = useTranslations();
  if (isEmpty(diff)) return <ToolDiffView diff={diff} />;
  return (
    <div
      role="group"
      aria-label={t("updates:diff.label")}
      tabIndex={0}
      className="max-h-[35dvh] overflow-y-auto rounded-md border bg-background p-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <ToolDiffView diff={diff} />
    </div>
  );
}

/** The same in one line, with the names behind a disclosure. */
export function ToolDiffSummary({ diff }: { diff: ToolDiff }) {
  const { t } = useTranslations();
  if (isEmpty(diff)) {
    return (
      <p className="text-xs text-muted-foreground">{t("updates:diff.same")}</p>
    );
  }
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
        {t("updates:diff.summary", {
          added: diff.added.length,
          removed: diff.removed.length,
          changed: diff.changed.length,
        })}
      </summary>
      <div className="mt-2 rounded-md border bg-muted/50 p-3 text-foreground">
        <ToolDiffView diff={diff} />
      </div>
    </details>
  );
}
