import type { SaveServerTemplateResponse } from "@repo/zod-types";
import { toast } from "sonner";

import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

/** What a change to a template or to its servers makes out of date. */
export function useRefreshTemplates() {
  const utils = trpc.useUtils();
  return () =>
    Promise.all([
      utils.frontend.serverTemplates.invalidate(),
      utils.frontend.mcpServers.invalidate(),
      utils.frontend.mcpUpdates.invalidate(),
      utils.frontend.namespaces.invalidate(),
    ]);
}

/** Says what saving a template did to the servers that follow it. */
export function useReportSaved() {
  const { t } = useTranslations();
  return (title: string, result: SaveServerTemplateResponse) => {
    const updated =
      result.updated > 0
        ? t("templates:result.servers", { count: result.updated })
        : undefined;
    if (result.leftOut.length === 0) {
      toast.success(title, { description: updated });
      return;
    }
    const byReason = new Map<string, string[]>();
    for (const { name, reason } of result.leftOut) {
      byReason.set(reason, [...(byReason.get(reason) ?? []), name]);
    }
    const servers = [...byReason]
      .map(([reason, names]) => `${names.join(", ")} (${reason})`)
      .join(", ");
    toast.warning(title, {
      description: [updated, t("templates:result.leftOut", { servers })]
        .filter(Boolean)
        .join(". "),
      duration: 12_000,
    });
  };
}
