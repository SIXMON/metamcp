"use client";

import {
  BellOff,
  CircleArrowUp,
  Eye,
  ListChecks,
  MoreHorizontal,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode, useMemo, useState } from "react";

import { PolicyControl } from "@/components/mcp-updates/policy-control";
import {
  UpdateDialog,
  type UpdateTarget,
} from "@/components/mcp-updates/update-dialog";
import {
  VersionChange,
  VersionStatusChip,
  VersionWarningChips,
} from "@/components/mcp-updates/version-status";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useServerVersions,
  useUpdateNotifications,
} from "@/hooks/useServerVersions";
import { useTranslations } from "@/hooks/useTranslations";
import { useCheckUpdates, useUpdatePolicy } from "@/hooks/useVersionActions";
import { getLocalizedPath } from "@/lib/i18n";
import { relativeTime } from "@/lib/relative-time";
import {
  hasUpdate,
  isUnpinned,
  isWorking,
  needsAttention,
  type ServerVersion,
} from "@/lib/server-versions";
import { cn } from "@/lib/utils";

const FILTERS = {
  all: () => true,
  update: hasUpdate,
  attention: needsAttention,
  unpinned: isUnpinned,
  untracked: ({ status }) => status === "untracked",
} satisfies Record<string, (server: ServerVersion) => boolean>;
type Filter = keyof typeof FILTERS;
const FILTER_NAMES = Object.keys(FILTERS) as Filter[];

/** What asks for something first, what cannot be followed last. */
const urgency = (server: ServerVersion): number =>
  needsAttention(server)
    ? 0
    : hasUpdate(server)
      ? 1
      : server.status === "untracked"
        ? 3
        : 2;

export default function UpdatesPage() {
  const { t } = useTranslations();
  const { data: servers, error, isLoading, refetch } = useServerVersions();
  useUpdateNotifications(servers);
  const check = useCheckUpdates();
  const [filter, setFilter] = useState<Filter>("all");
  const [target, setTarget] = useState<UpdateTarget | null>(null);

  const sorted = useMemo(
    () =>
      [...(servers ?? [])].sort(
        (a, b) =>
          urgency(a) - urgency(b) || a.serverName.localeCompare(b.serverName),
      ),
    [servers],
  );
  const shown = sorted.filter(FILTERS[filter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <CircleArrowUp className="size-8 shrink-0 text-primary" aria-hidden />
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              {t("updates:title")}
            </h1>
            <p className="text-muted-foreground">{t("updates:description")}</p>
          </div>
        </div>
        {servers?.some(({ canUpdate }) => canUpdate) && (
          <Button
            variant="outline"
            onClick={() => check.mutate({})}
            disabled={check.isPending}
          >
            <RefreshCw
              className={cn(
                check.isPending && "animate-spin motion-reduce:animate-none",
              )}
              aria-hidden
            />
            {t(check.isPending ? "updates:checking" : "updates:checkAll")}
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((row) => (
            <Skeleton key={row} className="h-16 w-full rounded-lg" />
          ))}
        </div>
      ) : error ? (
        <EmptyState title={t("updates:loadError")} description={error.message}>
          <Button variant="outline" onClick={() => refetch()}>
            {t("updates:retry")}
          </Button>
        </EmptyState>
      ) : sorted.length === 0 ? (
        <EmptyState
          title={t("updates:empty.title")}
          description={t("updates:empty.description")}
        />
      ) : (
        <>
          <div
            role="group"
            aria-label={t("updates:filterLabel")}
            className="flex flex-wrap gap-2"
          >
            {FILTER_NAMES.map((name) => {
              const count = sorted.filter(FILTERS[name]).length;
              if (count === 0 && name !== "all" && name !== filter) return null;
              return (
                <Button
                  key={name}
                  size="sm"
                  variant={name === filter ? "secondary" : "ghost"}
                  aria-pressed={name === filter}
                  onClick={() => setFilter(name)}
                >
                  {t(`updates:filters.${name}`)}
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {count}
                  </span>
                </Button>
              );
            })}
          </div>
          {shown.length === 0 ? (
            <EmptyState title={t("updates:empty.filtered")} />
          ) : (
            <UpdatesTable servers={shown} onUpdate={setTarget} />
          )}
        </>
      )}
      <UpdateDialog target={target} onClose={() => setTarget(null)} />
    </div>
  );
}

function EmptyState({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-12 text-center">
      <ListChecks className="size-10 text-muted-foreground" aria-hidden />
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && (
        <p className="max-w-md text-sm text-muted-foreground">{description}</p>
      )}
      {children}
    </div>
  );
}

/** A table that stacks its cells where it gets narrower than its content. */
function UpdatesTable({
  servers,
  onUpdate,
}: {
  servers: ServerVersion[];
  onUpdate: (target: UpdateTarget) => void;
}) {
  const { t } = useTranslations();
  const head = "px-3 py-3 text-left font-medium text-muted-foreground";
  return (
    <div className="@container rounded-lg border">
      <table className="w-full text-sm @max-4xl:block">
        <caption className="sr-only">{t("updates:title")}</caption>
        <thead className="border-b @max-4xl:hidden">
          <tr>
            <th scope="col" className={head}>
              {t("updates:columns.server")}
            </th>
            <th scope="col" className={head}>
              {t("updates:columns.version")}
            </th>
            <th scope="col" className={head}>
              {t("updates:columns.status")}
            </th>
            <th scope="col" className={head}>
              {t("updates:columns.policy")}
            </th>
            <th scope="col" className={head}>
              {t("updates:columns.checked")}
            </th>
            <th scope="col" className={head}>
              <span className="sr-only">{t("updates:columns.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y @max-4xl:block">
          {servers.map((server) => (
            <UpdatesRow
              key={server.serverUuid}
              server={server}
              onUpdate={onUpdate}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <td className="px-3 py-3 align-middle @max-4xl:block @max-4xl:px-0 @max-4xl:py-0">
      <span className="mb-1 hidden text-xs text-muted-foreground @max-4xl:block">
        {label}
      </span>
      {children}
    </td>
  );
}

function UpdatesRow({
  server,
  onUpdate,
}: {
  server: ServerVersion;
  onUpdate: (target: UpdateTarget) => void;
}) {
  const { t, locale } = useTranslations();
  const check = useCheckUpdates();
  const policy = useUpdatePolicy();
  const uuid = server.serverUuid;
  const tracked = server.status !== "untracked";
  const open = () => onUpdate({ uuid, name: server.serverName });
  const page = getLocalizedPath(`/mcp-servers/${uuid}`, locale);

  return (
    <tr className="@max-4xl:grid @max-4xl:gap-3 @max-4xl:p-4 @lg:@max-4xl:grid-cols-2">
      <th
        scope="row"
        className="max-w-72 px-3 py-3 text-left font-normal @max-4xl:block @max-4xl:max-w-none @max-4xl:p-0 @lg:@max-4xl:col-span-2"
      >
        <Link
          href={page}
          className="rounded-sm font-medium break-words underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {server.serverName}
        </Link>
        {server.packageName && (
          <span className="block font-mono text-xs break-words text-muted-foreground">
            {/* Breaks after the scope rather than anywhere */}
            {server.packageName.split("/").map((part, index) => (
              <Fragment key={part}>
                {index > 0 && (
                  <>
                    /<wbr />
                  </>
                )}
                {part}
              </Fragment>
            ))}
          </span>
        )}
      </th>
      <Cell label={t("updates:columns.version")}>
        <VersionChange
          from={tracked ? server.currentVersion : server.reportedVersion}
          to={
            tracked && server.status === "update_available"
              ? server.latestVersion
              : null
          }
          change={server.change}
          className="@4xl:flex-nowrap @4xl:whitespace-nowrap"
        />
      </Cell>
      <Cell label={t("updates:columns.status")}>
        <div className="flex flex-wrap items-center gap-1.5">
          <VersionStatusChip server={server} />
          <VersionWarningChips server={server} />
        </div>
      </Cell>
      <Cell label={t("updates:columns.policy")}>
        {tracked ? (
          <PolicyControl server={server} />
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </Cell>
      <Cell label={t("updates:columns.checked")}>
        <span className="text-muted-foreground">
          {server.checkedAt ? relativeTime(server.checkedAt, locale) : "—"}
        </span>
      </Cell>
      <td className="px-3 py-3 text-right @max-4xl:block @max-4xl:p-0 @max-4xl:text-left @lg:@max-4xl:col-span-2">
        <div className="inline-flex items-center gap-1">
          {server.canUpdate && (hasUpdate(server) || server.heldVersion) && (
            <Button size="sm" variant="outline" onClick={open}>
              {t(
                server.heldVersion
                  ? "updates:actions.review"
                  : "updates:actions.update",
              )}
            </Button>
          )}
          {server.canUpdate && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`${t("updates:columns.actions")}: ${server.serverName}`}
                >
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onClick={() => check.mutate({ uuid })}
                  disabled={check.isPending || isWorking(server)}
                >
                  <RefreshCw aria-hidden />
                  {t("updates:checkOne")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={open}>
                  <ListChecks aria-hidden />
                  {t(
                    isUnpinned(server)
                      ? "updates:actions.pin"
                      : "updates:actions.chooseVersion",
                  )}
                </DropdownMenuItem>
                {server.status === "update_available" && (
                  <DropdownMenuItem
                    onClick={() =>
                      policy.mutate({
                        uuid,
                        skippedVersion: server.skipped
                          ? null
                          : server.latestVersion,
                      })
                    }
                  >
                    {server.skipped ? (
                      <Eye aria-hidden />
                    ) : (
                      <BellOff aria-hidden />
                    )}
                    {t(
                      server.skipped
                        ? "updates:actions.unskip"
                        : "updates:actions.skip",
                    )}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </td>
    </tr>
  );
}
