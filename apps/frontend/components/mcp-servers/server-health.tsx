"use client";

import type { McpServer, McpServerHealthStatus } from "@repo/zod-types";
import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  LogIn,
  type LucideIcon,
  PlugZap,
} from "lucide-react";
import { toast } from "sonner";

import { RelativeTime } from "@/components/date-time";
import { StatusChip, type Tone } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { hasAccessLevel } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

const LOOKS: Record<McpServerHealthStatus, { tone: Tone; icon: LucideIcon }> = {
  untested: { tone: "quiet", icon: CircleDashed },
  working: { tone: "good", icon: CircleCheck },
  failing: { tone: "danger", icon: CircleAlert },
  auth_required: { tone: "review", icon: LogIn },
};

/** The most pressing first, when servers are sorted by status. */
export const HEALTH_ORDER: McpServerHealthStatus[] = [
  "failing",
  "auth_required",
  "untested",
  "working",
];

export function HealthChip({ status }: { status: McpServerHealthStatus }) {
  const { t } = useTranslations();
  return (
    <StatusChip {...LOOKS[status]}>
      {t(`mcp-servers:health.${status}`)}
    </StatusChip>
  );
}

/** Starts a server, or connects to it, and lists its tools. */
export function useTestServer() {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  return trpc.frontend.mcpServers.test.useMutation({
    onSuccess: (result) => {
      if (result.success) {
        toast.success(
          t("mcp-servers:health.testPassed", {
            count: result.tools?.length ?? 0,
          }),
        );
      }
    },
    onError: (error) =>
      toast.error(t("mcp-servers:health.testError"), {
        description: error.message,
      }),
    onSettled: () => {
      utils.frontend.mcpServers.get.invalidate();
      utils.frontend.mcpServers.list.invalidate();
      utils.frontend.tools.invalidate();
      utils.frontend.namespaces.invalidate();
      utils.frontend.attention.get.invalidate();
    },
  });
}

/**
 * How the last connections to a server went: the cause when they failed, and
 * a way to try again.
 */
export function ServerHealthCard({
  server,
  onConnect,
}: {
  server: McpServer;
  /** Signs in to the server, when it asks for it. */
  onConnect?: () => void;
}) {
  const { t } = useTranslations();
  const test = useTestServer();
  const health = server.health;
  if (!health) return null;

  const { status, lastError, lastErrorAt, lastSuccessAt } = health;
  const canTest = hasAccessLevel(server.access, "edit");
  const failed = status === "failing" || status === "auth_required";
  const signsIn = status === "auth_required" && server.url && onConnect;
  const [reason, ...output] = (lastError ?? "").split("\n\n");

  return (
    <section
      aria-labelledby="server-health"
      className={cn(
        "space-y-4 rounded-lg border p-6",
        status === "failing" && "border-tone-danger/40 bg-tone-danger/5",
        status === "auth_required" && "border-tone-admin/40 bg-tone-admin/5",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 id="server-health" className="text-lg font-semibold">
            {t("mcp-servers:health.title")}
          </h2>
          <HealthChip status={status} />
          <p className="text-sm text-muted-foreground">
            {failed && lastErrorAt ? (
              <>
                {t("mcp-servers:health.lastFailure")}{" "}
                <RelativeTime date={lastErrorAt} />
              </>
            ) : lastSuccessAt ? (
              <>
                {t("mcp-servers:health.lastSuccess")}{" "}
                <RelativeTime date={lastSuccessAt} />
              </>
            ) : null}
          </p>
        </div>
        {canTest && (
          <div className="flex flex-wrap gap-2">
            {signsIn && (
              <Button size="sm" onClick={onConnect}>
                <LogIn aria-hidden />
                {t("mcp-servers:health.signIn")}
              </Button>
            )}
            <Button
              size="sm"
              variant={status === "failing" ? "default" : "outline"}
              disabled={test.isPending}
              onClick={() => test.mutate({ uuid: server.uuid })}
            >
              <PlugZap
                className={cn(
                  test.isPending && "animate-pulse motion-reduce:animate-none",
                )}
                aria-hidden
              />
              {t(
                test.isPending
                  ? "mcp-servers:health.testing"
                  : failed
                    ? "mcp-servers:health.retry"
                    : "mcp-servers:health.test",
              )}
            </Button>
          </div>
        )}
      </div>

      {failed ? (
        <div className="space-y-3 text-sm" aria-live="polite">
          {reason ? (
            <p className="max-w-prose font-medium break-words">{reason}</p>
          ) : (
            !canTest && (
              <p className="max-w-prose text-muted-foreground">
                {t("mcp-servers:health.causeHidden")}
              </p>
            )
          )}
          {output.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-muted-foreground">
                {t("mcp-servers:health.output")}
              </p>
              <pre
                tabIndex={0}
                className="max-h-64 overflow-auto rounded-md border bg-background p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap"
              >
                {output.join("\n\n")}
              </pre>
            </div>
          )}
          <p className="max-w-prose text-muted-foreground">
            {t(
              health.disabled
                ? "mcp-servers:health.disabledHelp"
                : status === "auth_required"
                  ? "mcp-servers:health.authHelp"
                  : "mcp-servers:health.failingHelp",
            )}
          </p>
        </div>
      ) : (
        status === "untested" && (
          <p className="max-w-prose text-sm text-muted-foreground">
            {t("mcp-servers:health.untestedHelp")}
          </p>
        )
      )}
    </section>
  );
}
