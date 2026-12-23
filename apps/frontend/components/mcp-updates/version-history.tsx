"use client";

import { CircleAlert, CircleCheck, Hand, RefreshCw, Undo2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useTranslations } from "@/hooks/useTranslations";
import { relativeTime } from "@/lib/relative-time";
import { type ServerVersionDetails, shortVersion } from "@/lib/server-versions";
import { cn } from "@/lib/utils";

import { ToolDiffSummary } from "./tool-diff";
import { ErrorOutput } from "./update-dialog";
import { VersionChange } from "./version-status";

const KINDS = {
  updated: { icon: CircleCheck, tone: "text-tone-sso" },
  update_failed: { icon: CircleAlert, tone: "text-tone-danger" },
  update_held: { icon: Hand, tone: "text-tone-admin" },
  changed_upstream: { icon: RefreshCw, tone: "text-tone-editor" },
} as const;

/** Every change of version of a server, the last one first. */
export function VersionHistory({
  server,
  onRollback,
}: {
  server: ServerVersionDetails;
  onRollback: (version: string) => void;
}) {
  const { t, locale } = useTranslations();
  if (server.events.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("updates:history.empty")}
      </p>
    );
  }
  // Only the update that is in service can be undone
  const last = server.events.find(({ kind }) => kind === "updated");
  const undoable =
    server.canUpdate && last?.toVersion === server.currentVersion
      ? last
      : undefined;

  return (
    <ol className="space-y-4">
      {server.events.map((event) => {
        const { icon: Icon, tone } = KINDS[event.kind];
        const previous =
          event.uuid === undoable?.uuid ? event.fromVersion : null;
        return (
          <li key={event.uuid} className="flex gap-3">
            <Icon className={cn("mt-0.5 size-4 shrink-0", tone)} aria-hidden />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
                <span className="font-medium">
                  {t(`updates:history.${event.kind}`)}
                </span>
                {(event.fromVersion || event.toVersion) && (
                  <VersionChange
                    from={event.fromVersion}
                    to={event.toVersion}
                    className="text-[13px]"
                  />
                )}
                <span className="text-xs text-muted-foreground">
                  {[
                    event.kind !== "changed_upstream" &&
                      (event.automatic
                        ? t("updates:history.automatic")
                        : event.actorName &&
                          t("updates:history.by", { name: event.actorName })),
                    relativeTime(event.createdAt, locale),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              {event.message && (
                <details className="text-xs text-muted-foreground">
                  <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                    {t("updates:history.output")}
                  </summary>
                  <div className="mt-2 text-foreground">
                    <ErrorOutput text={event.message} />
                  </div>
                </details>
              )}
              {event.toolDiff && <ToolDiffSummary diff={event.toolDiff} />}
              {previous && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onRollback(previous)}
                >
                  <Undo2 aria-hidden />
                  {t("updates:history.rollback", {
                    version: shortVersion(previous),
                  })}
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
