"use client";

import {
  BellOff,
  CircleAlert,
  CircleArrowUp,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  Clock,
  Hand,
  LoaderCircle,
  PinOff,
  ShieldAlert,
} from "lucide-react";

import { StatusChip } from "@/components/status-chip";
import { useTranslations } from "@/hooks/useTranslations";
import {
  isCommit,
  isUnpinned,
  isWorking,
  type ServerVersion,
  shortVersion,
  splitVersionChange,
} from "@/lib/server-versions";
import { cn } from "@/lib/utils";

/** What the version of a server calls for, the most pressing first. */
export function VersionStatusChip({ server }: { server: ServerVersion }) {
  const { t } = useTranslations();

  if (server.job && isWorking(server)) {
    return (
      <StatusChip tone="update" icon={LoaderCircle} spin>
        <span role="status">
          {t(`updates:status.running_${server.job.kind}`, {
            version: shortVersion(server.job.version),
          })}
        </span>
      </StatusChip>
    );
  }
  if (server.heldVersion) {
    return (
      <StatusChip tone="review" icon={Hand}>
        {t("updates:status.held")}
      </StatusChip>
    );
  }
  switch (server.status) {
    case "update_available":
      return server.skipped ? (
        <StatusChip tone="quiet" icon={BellOff}>
          {t("updates:status.skipped")}
        </StatusChip>
      ) : (
        <StatusChip tone="update" icon={CircleArrowUp}>
          {server.commitsBehind
            ? t("updates:status.commits_behind", {
                count: server.commitsBehind,
              })
            : t("updates:status.update_available")}
          {server.change && (
            <span className="font-normal">
              · {t(`updates:change.${server.change}`)}
            </span>
          )}
        </StatusChip>
      );
    case "up_to_date":
      return (
        <StatusChip tone="good" icon={CircleCheck}>
          {t("updates:status.up_to_date")}
        </StatusChip>
      );
    case "check_failed":
      return (
        <StatusChip tone="danger" icon={CircleAlert} hint={server.checkError}>
          {t("updates:status.check_failed")}
        </StatusChip>
      );
    case "unknown":
      return (
        <StatusChip
          tone="quiet"
          icon={CircleHelp}
          hint={t("updates:card.unknownHelp")}
        >
          {t("updates:status.unknown")}
        </StatusChip>
      );
    case "unchecked":
      return (
        <StatusChip tone="quiet" icon={Clock}>
          {t("updates:status.unchecked")}
        </StatusChip>
      );
    default:
      return (
        <StatusChip
          tone="quiet"
          icon={CircleDashed}
          hint={
            server.untrackedReason
              ? t(`updates:untracked.${server.untrackedReason}`)
              : null
          }
        >
          {t("updates:status.untracked")}
        </StatusChip>
      );
  }
}

/** What is wrong with the version in use, next to its status. */
export function VersionWarningChips({ server }: { server: ServerVersion }) {
  const { t } = useTranslations();
  return (
    <>
      {server.advisories.length > 0 && (
        <StatusChip
          tone="danger"
          icon={ShieldAlert}
          hint={server.advisories
            .slice(0, 5)
            .map(({ id, summary }) => (summary ? `${id}: ${summary}` : id))
            .join("\n")}
        >
          {t("updates:advisories.short", { count: server.advisories.length })}
        </StatusChip>
      )}
      {server.deprecated !== null && (
        <StatusChip tone="danger" icon={CircleAlert} hint={server.deprecated}>
          {t("updates:deprecated")}
        </StatusChip>
      )}
      {isUnpinned(server) && (
        <StatusChip
          tone="quiet"
          icon={PinOff}
          hint={t(`updates:pin.${server.pin}`)}
        >
          {t("updates:notPinned")}
        </StatusChip>
      )}
    </>
  );
}

const CHANGE_TONES = {
  patch: "text-tone-sso",
  minor: "text-tone-editor",
  major: "text-tone-admin",
} as const;

/** The whole commit, where only its first digits are shown. */
const fullCommit = (version: string | null) =>
  version !== null && isCommit(version) ? version : undefined;

/**
 * 1.4.2 → 1.5.0, with the part that changes in evidence: how far a version
 * is shows before anything is read.
 */
export function VersionChange({
  from,
  to,
  change,
  className,
}: {
  from: string | null;
  to: string | null;
  change?: ServerVersion["change"];
  className?: string;
}) {
  const { t } = useTranslations();
  if (!to || from === to) {
    return (
      <span
        className={cn("font-mono tabular-nums", className)}
        title={fullCommit(from ?? to)}
      >
        {from || to ? (
          shortVersion(from ?? to ?? "")
        ) : (
          <span className="font-sans text-muted-foreground">
            {t("updates:card.unknown")}
          </span>
        )}
      </span>
    );
  }
  const [same, changed] = splitVersionChange(from, to);
  return (
    <span
      className={cn(
        "inline-flex flex-wrap items-baseline gap-x-2 font-mono tabular-nums",
        className,
      )}
    >
      <span
        className="break-all text-muted-foreground"
        title={fullCommit(from)}
      >
        {from ? shortVersion(from) : t("updates:card.unknown")}
      </span>
      <span aria-hidden className="text-muted-foreground">
        →
      </span>
      <span className="break-all" title={fullCommit(to)}>
        {same}
        <span
          className={cn(
            "font-semibold",
            change ? CHANGE_TONES[change] : "text-foreground",
          )}
        >
          {changed}
        </span>
      </span>
    </span>
  );
}
