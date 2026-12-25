"use client";

import type { Namespace } from "@repo/zod-types";
import { Eye, Hand, ShieldCheck } from "lucide-react";

import { StatusChip } from "@/components/status-chip";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

/** What a namespace does not expose, and the tools that wait for someone. */
export function NamespaceMarks({ namespace }: { namespace: Namespace }) {
  const { t } = useTranslations();
  const { data } = trpc.frontend.attention.get.useQuery(undefined, {
    staleTime: 60_000,
  });
  const waiting = data?.items.find(
    ({ kind, subject }) =>
      kind === "tools_review" && subject.uuid === namespace.uuid,
  )?.count;
  const reviews = namespace.new_tools === "review";
  if (!waiting && !reviews && !namespace.read_only) return null;

  return (
    <div className="flex flex-wrap gap-1.5">
      {waiting ? (
        <StatusChip tone="review" icon={Hand}>
          {t("namespaces:policy.waiting", { count: waiting })}
        </StatusChip>
      ) : (
        reviews && (
          <StatusChip
            tone="quiet"
            icon={ShieldCheck}
            hint={t("namespaces:policy.reviewHelp")}
          >
            {t("namespaces:policy.reviewed")}
          </StatusChip>
        )
      )}
      {namespace.read_only && (
        <StatusChip
          tone="quiet"
          icon={Eye}
          hint={t("namespaces:policy.readOnlyHelp")}
        >
          {t("namespaces:policy.readOnlyMark")}
        </StatusChip>
      )}
    </div>
  );
}
