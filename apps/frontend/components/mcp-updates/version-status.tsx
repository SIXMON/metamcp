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
  type LucideIcon,
  PinOff,
  ShieldAlert,
} from "lucide-react";
import type { ReactNode } from "react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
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

const TONES = {
  update: "text-tone-editor bg-tone-editor/10 border-tone-editor/25",
  good: "text-tone-sso bg-tone-sso/10 border-tone-sso/25",
  review: "text-tone-admin bg-tone-admin/10 border-tone-admin/25",
  danger: "text-tone-danger bg-tone-danger/10 border-tone-danger/25",
  quiet: "text-muted-foreground bg-muted border-border",
} as const;
type Tone = keyof typeof TONES;

/** A state, with an explanation reachable with the keyboard when it has one. */
function Chip({
  tone,
  icon: Icon,
  spin,
  hint,
  children,
}: {
  tone: Tone;
  icon: LucideIcon;
  spin?: boolean;
  hint?: string | null;
  children: ReactNode;
}) {
  const className = cn(
    "inline-flex min-h-6 w-fit items-center gap-1 rounded-md border px-2 py-0.5 text-left text-xs font-medium whitespace-nowrap",
    TONES[tone],
  );
  const content = (
    <>
      <Icon
        className={cn(
          "size-3.5 shrink-0",
          spin && "animate-spin motion-reduce:animate-none",
        )}
        aria-hidden
      />
      {children}
    </>
  );
  if (!hint) return <span className={className}>{content}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className={cn(className, "cursor-help")}>
          {content}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-80 whitespace-pre-line">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}

/** What the version of a server calls for, the most pressing first. */
export function VersionStatusChip({ server }: { server: ServerVersion }) {
  const { t } = useTranslations();

  if (server.job && isWorking(server)) {
    return (
      <Chip tone="update" icon={LoaderCircle} spin>
        <span role="status">
          {t(`updates:status.running_${server.job.kind}`, {
            version: shortVersion(server.job.version),
          })}
        </span>
      </Chip>
    );
  }
  if (server.heldVersion) {
    return (
      <Chip tone="review" icon={Hand}>
        {t("updates:status.held")}
      </Chip>
    );
  }
  switch (server.status) {
    case "update_available":
      return server.skipped ? (
        <Chip tone="quiet" icon={BellOff}>
          {t("updates:status.skipped")}
        </Chip>
      ) : (
        <Chip tone="update" icon={CircleArrowUp}>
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
        </Chip>
      );
    case "up_to_date":
      return (
        <Chip tone="good" icon={CircleCheck}>
          {t("updates:status.up_to_date")}
        </Chip>
      );
    case "check_failed":
      return (
        <Chip tone="danger" icon={CircleAlert} hint={server.checkError}>
          {t("updates:status.check_failed")}
        </Chip>
      );
    case "unknown":
      return (
        <Chip
          tone="quiet"
          icon={CircleHelp}
          hint={t("updates:card.unknownHelp")}
        >
          {t("updates:status.unknown")}
        </Chip>
      );
    case "unchecked":
      return (
        <Chip tone="quiet" icon={Clock}>
          {t("updates:status.unchecked")}
        </Chip>
      );
    default:
      return (
        <Chip
          tone="quiet"
          icon={CircleDashed}
          hint={
            server.untrackedReason
              ? t(`updates:untracked.${server.untrackedReason}`)
              : null
          }
        >
          {t("updates:status.untracked")}
        </Chip>
      );
  }
}

/** What is wrong with the version in use, next to its status. */
export function VersionWarningChips({ server }: { server: ServerVersion }) {
  const { t } = useTranslations();
  return (
    <>
      {server.advisories.length > 0 && (
        <Chip
          tone="danger"
          icon={ShieldAlert}
          hint={server.advisories
            .slice(0, 5)
            .map(({ id, summary }) => (summary ? `${id}: ${summary}` : id))
            .join("\n")}
        >
          {t("updates:advisories.short", { count: server.advisories.length })}
        </Chip>
      )}
      {server.deprecated !== null && (
        <Chip tone="danger" icon={CircleAlert} hint={server.deprecated}>
          {t("updates:deprecated")}
        </Chip>
      )}
      {isUnpinned(server) && (
        <Chip tone="quiet" icon={PinOff} hint={t(`updates:pin.${server.pin}`)}>
          {t("updates:notPinned")}
        </Chip>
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
