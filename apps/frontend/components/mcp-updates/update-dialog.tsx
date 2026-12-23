"use client";

import {
  CircleAlert,
  CircleCheck,
  FlaskConical,
  Hand,
  Lightbulb,
  LoaderCircle,
  type LucideIcon,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useServerVersion } from "@/hooks/useServerVersions";
import { useTranslations } from "@/hooks/useTranslations";
import { relativeTime } from "@/lib/relative-time";
import { type ServerVersionDetails, shortVersion } from "@/lib/server-versions";
import { type RouterOutputs, trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

import { SharedVersion } from "./shared-version";
import { isBreaking, ToolDiffBox } from "./tool-diff";

type Release = RouterOutputs["frontend"]["mcpUpdates"]["releases"][number];

/** Below this age a release may still turn out to be harmful. */
const RECENT_MS = 3 * 86_400_000;

export interface UpdateTarget {
  uuid: string;
  name: string;
  /** Picked at first; the version to review, else the latest, by default. */
  version?: string;
}

/** Chooses, tests and installs another version of a server. */
export function UpdateDialog({
  target,
  onClose,
}: {
  target: UpdateTarget | null;
  onClose: () => void;
}) {
  const { t } = useTranslations();
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        {target && (
          <>
            <DialogHeader>
              <DialogTitle className="pr-6 leading-snug">
                {t("updates:dialog.title", { name: target.name })}
              </DialogTitle>
              <DialogDescription>
                {t("updates:dialog.testHelp")}
              </DialogDescription>
            </DialogHeader>
            <UpdateForm key={target.uuid} target={target} onClose={onClose} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function UpdateForm({
  target,
  onClose,
}: {
  target: UpdateTarget;
  onClose: () => void;
}) {
  const { t, locale } = useTranslations();
  const utils = trpc.useUtils();
  const { data: server, error } = useServerVersion(target.uuid);
  const releases = trpc.frontend.mcpUpdates.releases.useQuery(
    { uuid: target.uuid },
    { staleTime: 300_000 },
  );
  const [chosen, setChosen] = useState(target.version);

  const failedToStart = (description?: string) =>
    toast.error(t("updates:dialog.startFailed"), { description });
  const outcome = {
    onSuccess: async (result: { success: boolean; message?: string }) => {
      if (!result.success) failedToStart(result.message);
      await Promise.all([
        utils.frontend.mcpUpdates.get.invalidate({ uuid: target.uuid }),
        utils.frontend.mcpUpdates.list.invalidate(),
      ]);
    },
    onError: (reason: { message: string }) => failedToStart(reason.message),
  };
  const trial = trpc.frontend.mcpUpdates.startTrial.useMutation(outcome);
  const update = trpc.frontend.mcpUpdates.startUpdate.useMutation(outcome);

  if (error) {
    return <Notice tone="danger" icon={CircleAlert} title={error.message} />;
  }
  if (!server) return <Skeleton className="h-40 w-full rounded-lg" />;

  // A pin may name a commit by its first digits only
  const current =
    releases.data?.find(
      ({ version }) =>
        server.registry === "git" &&
        server.currentVersion &&
        /^[0-9a-f]{7,}$/i.test(server.currentVersion) &&
        version.startsWith(server.currentVersion.toLowerCase()),
    )?.version ?? server.currentVersion;
  const running = server.job?.state === "running" ? server.job : null;
  // While a version is tried or installed, the dialog is about that one
  const version =
    running?.version ??
    chosen ??
    // Back to a trial that ended while the dialog was closed
    (server.job?.kind === "trial" ? server.job.version : null) ??
    server.heldVersion ??
    server.latestVersion ??
    current ??
    "";
  const options = releaseOptions(releases.data, [version, current]);
  const release = options.find((option) => option.version === version);
  const isRecent =
    release?.publishedAt &&
    Date.now() - new Date(release.publishedAt).getTime() < RECENT_MS;

  const job = server.job?.version === version ? server.job : null;
  const failed = job?.state === "failed";
  const installed = version === current && server.pin === "exact";
  const isBusy =
    running !== null || trial.isPending || update.isPending || !version;
  const request = { uuid: target.uuid, version };

  return (
    <>
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Label htmlFor="update-version">
              {t("updates:dialog.version")}
            </Label>
            {current && (
              <span className="text-xs text-muted-foreground">
                {t("updates:card.current")}{" "}
                <span className="font-mono text-foreground">
                  {shortVersion(current)}
                </span>
              </span>
            )}
          </div>
          <Select value={version} onValueChange={setChosen} disabled={isBusy}>
            <SelectTrigger id="update-version" className="w-full font-mono">
              <SelectValue placeholder={t("updates:card.unknown")} />
            </SelectTrigger>
            <SelectContent className="max-h-72 max-w-(--radix-select-trigger-width)">
              {options.map((option) => (
                <SelectItem
                  key={option.version}
                  value={option.version}
                  description={releaseNotes(option, current, t, locale)}
                >
                  <span className="font-mono">
                    {shortVersion(option.version)}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {releases.error && (
            <p className="text-sm text-tone-danger">
              {t("updates:dialog.releasesFailed")}
            </p>
          )}
          {isRecent && release?.publishedAt && !installed && (
            <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
              <Lightbulb className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t("updates:dialog.recent", {
                when: relativeTime(release.publishedAt, locale),
              })}
            </p>
          )}
        </div>

        <SharedVersion server={server} />

        <div aria-live="polite">
          <JobReport server={server} version={version} job={job} />
        </div>
      </div>

      <DialogFooter className="gap-2">
        <Button variant="ghost" onClick={onClose}>
          {t("updates:dialog.close")}
        </Button>
        {!installed && (
          <>
            <Button
              variant="outline"
              onClick={() => trial.mutate(request)}
              disabled={
                isBusy || (job?.kind === "trial" && job.state === "succeeded")
              }
            >
              <FlaskConical aria-hidden />
              {t("updates:dialog.test")}
            </Button>
            {failed ? (
              <Button
                variant="destructive"
                onClick={() =>
                  update.mutate({ ...request, withoutTrial: true })
                }
                disabled={isBusy}
              >
                {t("updates:dialog.updateAnyway")}
              </Button>
            ) : (
              <Button onClick={() => update.mutate(request)} disabled={isBusy}>
                {t("updates:dialog.update", {
                  version: shortVersion(version),
                })}
              </Button>
            )}
          </>
        )}
      </DialogFooter>
    </>
  );
}

/** How the trial or the update of the chosen version goes, or went. */
function JobReport({
  server,
  version,
  job,
}: {
  server: ServerVersionDetails;
  version: string;
  job: ServerVersionDetails["job"];
}) {
  const { t } = useTranslations();

  if (job?.state === "running") {
    return (
      <Notice
        tone="neutral"
        icon={LoaderCircle}
        spin
        title={t(
          job.kind === "trial"
            ? "updates:dialog.testing"
            : "updates:dialog.updating",
          { version: shortVersion(version) },
        )}
      />
    );
  }
  if (job?.state === "failed") {
    return (
      <Notice
        tone="danger"
        icon={CircleAlert}
        title={t(
          job.kind === "trial"
            ? "updates:dialog.testFailed"
            : "updates:dialog.updateFailed",
        )}
      >
        {job.error && <ErrorOutput text={job.error} />}
      </Notice>
    );
  }
  if (job) {
    const breaking = job.toolDiff !== null && isBreaking(job.toolDiff);
    const compared = job.kind === "update" || job.toolDiff !== null;
    return (
      <Notice
        tone={breaking || !compared ? "review" : "good"}
        icon={breaking || !compared ? TriangleAlert : CircleCheck}
        title={
          job.kind === "update"
            ? t("updates:dialog.updated", {
                name: server.serverName,
                version: shortVersion(version),
              })
            : t("updates:dialog.testPassed", { count: job.toolCount ?? 0 })
        }
      >
        {breaking && <p className="text-sm">{t("updates:diff.risk")}</p>}
        {!compared && <p className="text-sm">{t("updates:diff.unknown")}</p>}
        {job.toolDiff && <ToolDiffBox diff={job.toolDiff} />}
      </Notice>
    );
  }

  // Why an automatic update of this version was not installed
  const kept =
    server.heldVersion === version
      ? server.events.find(
          ({ kind, toVersion }) =>
            toVersion === version &&
            (kind === "update_held" || kind === "update_failed"),
        )
      : undefined;
  if (!kept) return null;
  return (
    <Notice tone="review" icon={Hand} title={t(`updates:history.${kept.kind}`)}>
      {kept.message && <ErrorOutput text={kept.message} />}
      {kept.toolDiff && <ToolDiffBox diff={kept.toolDiff} />}
    </Notice>
  );
}

const NOTICE_TONES = {
  neutral: ["border-border bg-muted/50", "text-muted-foreground"],
  good: ["border-tone-sso/25 bg-tone-sso/5", "text-tone-sso"],
  review: ["border-tone-admin/25 bg-tone-admin/5", "text-tone-admin"],
  danger: ["border-tone-danger/25 bg-tone-danger/5", "text-tone-danger"],
} as const;

function Notice({
  tone,
  icon: Icon,
  spin,
  title,
  children,
}: {
  tone: keyof typeof NOTICE_TONES;
  icon: LucideIcon;
  spin?: boolean;
  title: string;
  children?: ReactNode;
}) {
  const [box, accent] = NOTICE_TONES[tone];
  return (
    <div className={cn("flex items-start gap-3 rounded-lg border p-4", box)}>
      <Icon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          accent,
          spin && "animate-spin motion-reduce:animate-none",
        )}
        aria-hidden
      />
      <div className="min-w-0 flex-1 space-y-3">
        <p className="text-sm font-medium">{title}</p>
        {children}
      </div>
    </div>
  );
}

/** What the server printed: kept as it is, in a box that scrolls. */
export function ErrorOutput({ text }: { text: string }) {
  if (!text.includes("\n")) {
    return <p className="break-words text-sm">{text}</p>;
  }
  return (
    <pre
      tabIndex={0}
      className="max-h-48 overflow-auto rounded-md border bg-background p-3 font-mono text-xs whitespace-pre-wrap break-words"
    >
      {text}
    </pre>
  );
}

/**
 * The versions to choose from, newest first. Pre-releases and withdrawn
 * versions are left out, except those in `always`.
 */
function releaseOptions(
  releases: Release[] | undefined,
  always: (string | null)[],
): Release[] {
  const kept = new Set(always.filter(Boolean));
  const listed = (releases ?? []).filter(
    ({ version, prerelease, withdrawn }) =>
      kept.has(version) || (!prerelease && !withdrawn),
  );
  // Older than the versions the backend lists
  const missing = [...kept].filter(
    (version) => !listed.some((release) => release.version === version),
  );
  return [
    ...listed,
    ...missing.map((version) => ({
      version: version as string,
      publishedAt: null,
      prerelease: false,
      withdrawn: false,
    })),
  ];
}

function releaseNotes(
  release: Release,
  current: string | null,
  t: ReturnType<typeof useTranslations>["t"],
  locale: string,
): string | undefined {
  const notes = [
    // What a commit does
    release.title,
    release.version === current && t("updates:dialog.current"),
    release.publishedAt &&
      t("updates:card.published", {
        when: relativeTime(release.publishedAt, locale),
      }),
    release.prerelease && t("updates:dialog.prerelease"),
    release.withdrawn && t("updates:dialog.withdrawn"),
  ].filter(Boolean);
  return notes.length > 0 ? notes.join(" · ") : undefined;
}
