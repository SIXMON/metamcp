"use client";

import type { McpServer } from "@repo/zod-types";
import { CircleAlert, LayoutTemplate } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { hasAccessLevel } from "@/hooks/useAccess";
import { useRefreshTemplates } from "@/hooks/useServerTemplates";
import { useTranslations } from "@/hooks/useTranslations";
import { getLocalizedPath } from "@/lib/i18n";
import { trpc } from "@/lib/trpc";

import { ConfirmDialog } from "./confirm-dialog";

/** On the page of a server: where its configuration comes from. */
export function FollowedTemplate({ server }: { server: McpServer }) {
  const { t, locale } = useTranslations();
  const refresh = useRefreshTemplates();
  const [isConfirming, setIsConfirming] = useState(false);
  const failed = (description?: string) =>
    toast.error(t("templates:server.detachFailed"), { description });
  const detach = trpc.frontend.serverTemplates.detach.useMutation({
    onSuccess: async (result) => {
      if (!result.success) return failed(result.message);
      toast.success(t("templates:server.detached"));
      await refresh();
    },
    onError: (error) => failed(error.message),
  });

  const { template } = server;
  if (!template) return null;
  return (
    <section
      aria-labelledby="server-template"
      className="space-y-4 rounded-lg border p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <LayoutTemplate
            className="mt-1 size-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <div className="space-y-1">
            <h3 id="server-template" className="text-lg font-semibold">
              {t("templates:server.follows", { name: template.name })}
            </h3>
            <p className="max-w-prose text-sm text-muted-foreground">
              {t("templates:server.followsHelp")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href={getLocalizedPath("/mcp-servers/templates", locale)}>
              {t("templates:server.see")}
            </Link>
          </Button>
          {hasAccessLevel(server.access, "edit") && (
            <Button
              variant="outline"
              size="sm"
              disabled={detach.isPending}
              onClick={() => setIsConfirming(true)}
            >
              {t("templates:server.detach")}
            </Button>
          )}
        </div>
      </div>
      {template.missing.length > 0 && (
        <p className="flex items-start gap-2 text-sm text-tone-admin">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("templates:server.missing", {
            names: template.missing.join(", "),
          })}
        </p>
      )}
      <ConfirmDialog
        open={isConfirming}
        title={t("templates:server.detachTitle", { name: server.name })}
        description={t("templates:server.detachDescription")}
        action={t("templates:server.detach")}
        onConfirm={() => detach.mutate({ uuid: server.uuid })}
        onClose={() => setIsConfirming(false)}
      />
    </section>
  );
}
