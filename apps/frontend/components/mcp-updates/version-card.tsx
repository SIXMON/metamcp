"use client";

import { BellOff, ExternalLink, PinOff, RefreshCw } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useServerVersion,
  useUpdateNotifications,
} from "@/hooks/useServerVersions";
import { useTranslations } from "@/hooks/useTranslations";
import { useCheckUpdates, useUpdatePolicy } from "@/hooks/useVersionActions";
import { relativeTime } from "@/lib/relative-time";
import {
  hasUpdate,
  isUnpinned,
  isWorking,
  shortVersion,
} from "@/lib/server-versions";
import { cn } from "@/lib/utils";

import { PolicyControl } from "./policy-control";
import { SharedVersion } from "./shared-version";
import { UpdateDialog, type UpdateTarget } from "./update-dialog";
import { VersionHistory } from "./version-history";
import {
  VersionChange,
  VersionStatusChip,
  VersionWarningChips,
} from "./version-status";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

function OutsideLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 break-all rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {children}
      <ExternalLink className="size-3 shrink-0" aria-hidden />
    </a>
  );
}

/** The version of a server, on its page. */
export function VersionCard({ uuid }: { uuid: string }) {
  const { t, locale } = useTranslations();
  const { data: server, error } = useServerVersion(uuid);
  const watched = useMemo(() => (server ? [server] : undefined), [server]);
  useUpdateNotifications(watched);
  const check = useCheckUpdates();
  const policy = useUpdatePolicy();
  const [target, setTarget] = useState<UpdateTarget | null>(null);

  // The rest of the page does not depend on it
  if (error) return null;
  if (!server) return <Skeleton className="h-44 w-full rounded-lg" />;

  const tracked = server.status !== "untracked";
  const openDialog = (version?: string) =>
    setTarget({ uuid, name: server.serverName, version });
  const updatable = hasUpdate(server) || server.heldVersion !== null;
  // Installed from its repository: the package and its source are the same
  const isFromGit = server.registry === "git";
  const packageUrl = isFromGit ? server.repositoryUrl : server.packageUrl;

  return (
    <section
      aria-labelledby="server-version"
      className="space-y-5 rounded-lg border p-6"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id="server-version" className="mr-1 text-lg font-semibold">
            {t("updates:card.title")}
          </h3>
          <VersionStatusChip server={server} />
          <VersionWarningChips server={server} />
        </div>
        {server.canUpdate && (
          <div className="flex flex-wrap items-center gap-2">
            {server.latestVersion && server.status === "update_available" && (
              <Button
                variant="ghost"
                size="sm"
                disabled={policy.isPending}
                onClick={() =>
                  policy.mutate({
                    uuid,
                    skippedVersion: server.skipped
                      ? null
                      : server.latestVersion,
                  })
                }
              >
                {!server.skipped && <BellOff aria-hidden />}
                {t(
                  server.skipped
                    ? "updates:actions.unskip"
                    : "updates:actions.skip",
                )}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => check.mutate({ uuid })}
              disabled={check.isPending || isWorking(server)}
            >
              <RefreshCw
                className={cn(
                  check.isPending && "animate-spin motion-reduce:animate-none",
                )}
                aria-hidden
              />
              {t(check.isPending ? "updates:checking" : "updates:checkOne")}
            </Button>
            <Button
              size="sm"
              variant={updatable ? "default" : "outline"}
              onClick={() => openDialog()}
            >
              {t(
                server.heldVersion
                  ? "updates:actions.review"
                  : updatable
                    ? "updates:actions.update"
                    : isUnpinned(server)
                      ? "updates:actions.pin"
                      : "updates:actions.chooseVersion",
              )}
            </Button>
          </div>
        )}
      </header>

      {tracked ? (
        <>
          <VersionChange
            from={server.currentVersion}
            to={server.latestVersion}
            change={server.change}
            className="text-2xl"
          />
          <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[2fr_2fr_1.5fr_1fr]">
            {server.packageName && (
              <Fact label={t("updates:card.package")}>
                {packageUrl ? (
                  <OutsideLink href={packageUrl}>
                    {server.packageName}
                  </OutsideLink>
                ) : (
                  server.packageName
                )}
              </Fact>
            )}
            {server.repositoryUrl && !isFromGit && (
              <Fact label={t("updates:card.source")}>
                <OutsideLink href={server.repositoryUrl}>
                  {server.repositoryUrl.replace(/^https:\/\//, "")}
                </OutsideLink>
              </Fact>
            )}
            <Fact label={t("updates:card.latest")}>
              {server.latestVersion
                ? shortVersion(server.latestVersion)
                : t("updates:card.unknown")}
              {server.latestPublishedAt && (
                <span className="text-muted-foreground">
                  {" "}
                  {t("updates:card.published", {
                    when: relativeTime(server.latestPublishedAt, locale),
                  })}
                </span>
              )}
            </Fact>
            <Fact label={t("updates:columns.checked")}>
              {server.checkedAt
                ? relativeTime(server.checkedAt, locale)
                : t("updates:neverChecked")}
            </Fact>
          </dl>
          <SharedVersion server={server} />
          {isUnpinned(server) && (
            <p className="flex max-w-prose items-start gap-2 text-sm text-muted-foreground">
              <PinOff className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t(`updates:pin.${server.pin}`)}
            </p>
          )}
          {server.deprecated && (
            <p className="rounded-lg border border-tone-danger/25 bg-tone-danger/5 p-4 text-sm">
              <span className="font-medium">{t("updates:deprecated")}</span>
              <span className="block break-words">{server.deprecated}</span>
            </p>
          )}
          {server.advisories.length > 0 && (
            <div className="space-y-2 rounded-lg border border-tone-danger/25 bg-tone-danger/5 p-4 text-sm">
              <h4 className="font-medium">
                {t("updates:advisories.title", {
                  count: server.advisories.length,
                })}
              </h4>
              <ul className="space-y-1">
                {server.advisories.map((advisory) => (
                  <li key={advisory.id}>
                    {advisory.url ? (
                      <OutsideLink href={advisory.url}>
                        {advisory.id}
                      </OutsideLink>
                    ) : (
                      advisory.id
                    )}
                    {advisory.severity && (
                      <span className="ml-2 text-xs font-medium text-tone-danger">
                        {advisory.severity}
                      </span>
                    )}
                    {advisory.summary && (
                      <span className="text-muted-foreground">
                        {" "}
                        {advisory.summary}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="space-y-2">
            <h4 className="text-sm font-medium">{t("updates:policy.label")}</h4>
            <PolicyControl server={server} />
            <p className="max-w-prose text-sm text-muted-foreground">
              {t(`updates:policy.${server.policy}Help`)}
            </p>
          </div>
        </>
      ) : (
        <div className="space-y-2 text-sm">
          {server.untrackedReason && (
            <p className="max-w-prose text-muted-foreground">
              {t(`updates:untracked.${server.untrackedReason}`)}
            </p>
          )}
          {server.reportedVersion && (
            <p>
              {t("updates:card.reported")}{" "}
              <span className="font-mono">{server.reportedVersion}</span>
            </p>
          )}
        </div>
      )}

      {(tracked || server.events.length > 0) && (
        <div className="space-y-3 border-t pt-5">
          <h4 className="text-sm font-medium">{t("updates:history.title")}</h4>
          <VersionHistory server={server} onRollback={openDialog} />
        </div>
      )}
      <UpdateDialog target={target} onClose={() => setTarget(null)} />
    </section>
  );
}
