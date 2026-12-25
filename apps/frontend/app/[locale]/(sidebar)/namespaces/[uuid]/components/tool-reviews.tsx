"use client";

import type { NamespaceTool, ToolStatus } from "@repo/zod-types";
import { Check, FilePenLine, Hand, Sparkles, X } from "lucide-react";
import { useState } from "react";

import { RelativeTime } from "@/components/date-time";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { useTranslations } from "@/hooks/useTranslations";
import { toolChanges } from "@/lib/tool-changes";

/** Many come at once when a server is replaced by another version of it. */
const SHOWN_AT_FIRST = 10;

/** The tools a server added or changed, hidden until someone accepts them. */
export function ToolReviews({
  tools,
  canEdit,
  busy,
  onDecide,
}: {
  tools: NamespaceTool[];
  canEdit: boolean;
  busy: boolean;
  onDecide: (toolUuids: string[], status: ToolStatus) => void;
}) {
  const { t } = useTranslations();
  const [showAll, setShowAll] = useState(false);
  if (tools.length === 0) return null;

  const all = tools.map(({ uuid }) => uuid);
  const shown = showAll ? tools : tools.slice(0, SHOWN_AT_FIRST);
  return (
    <section
      aria-labelledby="tool-reviews"
      className="rounded-lg border border-tone-admin/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-tone-admin/25 bg-tone-admin/5 px-4 py-3">
        <div className="space-y-0.5">
          <h3
            id="tool-reviews"
            className="flex items-center gap-2 text-sm font-semibold"
          >
            <Hand className="size-4 text-tone-admin" aria-hidden />
            {t("namespaces:reviews.title", { count: tools.length })}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t(
              canEdit ? "namespaces:reviews.help" : "namespaces:reviews.others",
            )}
          </p>
        </div>
        {canEdit && tools.length > 1 && (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => onDecide(all, "INACTIVE")}
            >
              {t("namespaces:reviews.refuseAll")}
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => onDecide(all, "ACTIVE")}
            >
              {t("namespaces:reviews.acceptAll")}
            </Button>
          </div>
        )}
      </div>

      <ul className="divide-y">
        {shown.map((tool) => (
          <li key={tool.uuid} className="space-y-3 px-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-sm font-medium break-all">
                    {tool.name}
                  </code>
                  <StatusChip
                    tone={tool.acceptedDefinition ? "review" : "update"}
                    icon={tool.acceptedDefinition ? FilePenLine : Sparkles}
                  >
                    {t(
                      tool.acceptedDefinition
                        ? "namespaces:reviews.changed"
                        : "namespaces:reviews.new",
                    )}
                  </StatusChip>
                </div>
                <p className="text-xs text-muted-foreground">
                  {tool.serverName}
                  {tool.pendingSince && (
                    <>
                      , <RelativeTime date={tool.pendingSince} />
                    </>
                  )}
                </p>
              </div>
              {canEdit && (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    aria-label={t("namespaces:reviews.refuseTool", {
                      name: tool.name,
                    })}
                    onClick={() => onDecide([tool.uuid], "INACTIVE")}
                  >
                    <X aria-hidden />
                    {t("namespaces:reviews.refuse")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    aria-label={t("namespaces:reviews.acceptTool", {
                      name: tool.name,
                    })}
                    onClick={() => onDecide([tool.uuid], "ACTIVE")}
                  >
                    <Check aria-hidden />
                    {t("namespaces:reviews.accept")}
                  </Button>
                </div>
              )}
            </div>
            {tool.acceptedDefinition ? (
              <Changes tool={tool} />
            ) : (
              <p className="max-w-prose text-sm break-words whitespace-pre-wrap">
                {tool.description || t("namespaces:tools.noDescription")}
              </p>
            )}
            <FullDefinition tool={tool} />
          </li>
        ))}
      </ul>
      {tools.length > shown.length && (
        <div className="border-t p-2 text-center">
          <Button variant="ghost" size="sm" onClick={() => setShowAll(true)}>
            {t("namespaces:reviews.showMore", {
              count: tools.length - shown.length,
            })}
          </Button>
        </div>
      )}
    </section>
  );
}

/** What was accepted, struck through, above what the server lists now. */
function Changes({ tool }: { tool: NamespaceTool }) {
  const { t } = useTranslations();
  if (!tool.acceptedDefinition) return null;
  const { description, parameters, otherSchema } = toolChanges(
    tool.acceptedDefinition,
    tool,
  );
  return (
    <div className="space-y-3 text-sm">
      <dl className="space-y-3">
        {description && (
          <div className="space-y-1">
            <dt className="font-medium">{t("common:description")}</dt>
            <Difference before={description.before} after={description.after} />
          </div>
        )}
        {parameters.map(({ name, before, after }) => (
          <div key={name} className="space-y-1">
            <dt className="font-medium">
              {t(
                before === undefined
                  ? "namespaces:reviews.parameterAdded"
                  : after === undefined
                    ? "namespaces:reviews.parameterRemoved"
                    : "namespaces:reviews.parameterChanged",
              )}{" "}
              <code className="font-mono">{name}</code>
            </dt>
            <Difference before={before} after={after} code />
          </div>
        ))}
      </dl>
      {otherSchema && (
        <p className="text-muted-foreground">
          {t("namespaces:reviews.schemaChanged")}
        </p>
      )}
    </div>
  );
}

function Difference({
  before,
  after,
  code,
}: {
  before?: string;
  after?: string;
  code?: boolean;
}) {
  const text = `max-w-prose break-words whitespace-pre-wrap ${code ? "font-mono text-xs" : ""}`;
  return (
    <>
      {before && (
        <dd className={text}>
          <del className="text-muted-foreground decoration-tone-danger/60">
            {before}
          </del>
        </dd>
      )}
      {after && (
        <dd className={text}>
          <ins className="bg-tone-sso/10 no-underline">{after}</ins>
        </dd>
      )}
    </>
  );
}

function FullDefinition({ tool }: { tool: NamespaceTool }) {
  const { t } = useTranslations();
  return (
    <details className="text-sm">
      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
        {t("namespaces:tools.definition")}
      </summary>
      <div className="mt-2">
        <CodeBlock language="json" maxHeight="300px" className="text-xs">
          {JSON.stringify(
            {
              description: tool.description,
              annotations: tool.annotations ?? undefined,
              inputSchema: tool.toolSchema,
            },
            null,
            2,
          )}
        </CodeBlock>
      </div>
    </details>
  );
}
