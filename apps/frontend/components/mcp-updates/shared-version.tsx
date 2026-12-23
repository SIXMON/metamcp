"use client";

import { LayoutTemplate } from "lucide-react";

import { useTranslations } from "@/hooks/useTranslations";
import type { ServerVersion } from "@/lib/server-versions";

/** The version of a server that follows a template is also that of others. */
export function SharedVersion({ server }: { server: ServerVersion }) {
  const { t } = useTranslations();
  const others = (server.template?.serverCount ?? 1) - 1;
  if (!server.template || others < 1) return null;
  return (
    <p className="flex max-w-prose items-start gap-2 text-sm text-muted-foreground">
      <LayoutTemplate className="mt-0.5 size-4 shrink-0" aria-hidden />
      {t("templates:server.updatesToo", {
        name: server.template.name,
        count: others,
      })}
    </p>
  );
}
