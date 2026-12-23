"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { useTranslations } from "@/hooks/useTranslations";
import { getLocalizedPath } from "@/lib/i18n";
import type { UnusedToolsOfNamespace } from "@/lib/usage";

/** Tools that take room in the context of the model for nothing. */
export function UnusedTools({
  namespaces,
  everyone,
}: {
  namespaces: UnusedToolsOfNamespace[];
  everyone: boolean;
}) {
  const { t } = useTranslations();
  const titleId = useId();
  if (namespaces.length === 0) return null;
  return (
    <section aria-labelledby={titleId} className="space-y-3">
      <div className="space-y-1">
        <h2 id={titleId} className="text-lg font-semibold">
          {t(everyone ? "usage:unused.title" : "usage:unused.titleOwn")}
        </h2>
        <p className="max-w-prose text-sm text-muted-foreground">
          {t("usage:unused.description")}
        </p>
      </div>
      <div className="divide-y rounded-xl border">
        {namespaces.map((namespace) => (
          <Namespace key={namespace.namespaceUuid} namespace={namespace} />
        ))}
      </div>
    </section>
  );
}

function Namespace({ namespace }: { namespace: UnusedToolsOfNamespace }) {
  const { t, locale } = useTranslations();
  const { tools, toolCount } = namespace;
  const tokens = tools.reduce((total, tool) => total + tool.tokens, 0);
  const servers = new Map<string, typeof tools>();
  for (const tool of tools) {
    const group = servers.get(tool.serverUuid);
    if (group) group.push(tool);
    else servers.set(tool.serverUuid, [tool]);
  }

  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        <span className="font-medium break-all">{namespace.namespaceName}</span>
        <span className="text-muted-foreground tabular-nums sm:ml-auto">
          {t("usage:unused.count", { count: tools.length, total: toolCount })}
        </span>
        <span className="text-muted-foreground tabular-nums">
          {t("usage:unused.tokens", {
            tokens: new Intl.NumberFormat(locale, {
              maximumSignificantDigits: 2,
            }).format(tokens),
          })}
        </span>
      </summary>
      <div className="space-y-4 px-4 pt-1 pb-4 sm:pl-11">
        {[...servers].map(([uuid, unused]) => (
          <div key={uuid} className="space-y-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">
              {unused[0]!.serverName}
            </h3>
            <ul className="flex flex-wrap gap-1.5">
              {unused.map(({ toolName }) => (
                <li
                  key={toolName}
                  className="rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-xs break-all"
                >
                  {toolName}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <Link
          href={getLocalizedPath(
            `/namespaces/${namespace.namespaceUuid}`,
            locale,
          )}
          className="inline-block rounded-sm text-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {t("usage:unused.manage")}
        </Link>
      </div>
    </details>
  );
}
