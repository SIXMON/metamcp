"use client";

import { FileTerminal, Pause, Play, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTranslations } from "@/hooks/useTranslations";
import { initializeLogsPolling, useLogsStore } from "@/lib/stores/logs-store";

export default function LiveLogsPage() {
  const { t, locale } = useTranslations();
  const [clearing, setClearing] = useState(false);
  const {
    logs,
    isLoading,
    isAutoRefreshing,
    totalCount,
    lastFetch,
    fetchLogs,
    clearLogs,
    setAutoRefresh,
  } = useLogsStore();

  useEffect(() => {
    initializeLogsPolling();
  }, []);

  const clear = async () => {
    try {
      await clearLogs();
      toast.success(t("logs:logsClearSuccess"));
      setClearing(false);
    } catch {
      toast.error(t("logs:logsClearError"));
    }
  };
  const time = (date: Date) => new Date(date).toLocaleTimeString(locale);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={FileTerminal}
        title={t("logs:title")}
        description={t("logs:subtitle")}
      >
        <Button
          variant="outline"
          onClick={() => setAutoRefresh(!isAutoRefreshing)}
        >
          {isAutoRefreshing ? <Pause aria-hidden /> : <Play aria-hidden />}
          {t(isAutoRefreshing ? "logs:pause" : "logs:resume")}
        </Button>
        {!isAutoRefreshing && (
          <Button
            variant="outline"
            onClick={() => void fetchLogs()}
            disabled={isLoading}
          >
            <RefreshCw
              className={
                isLoading ? "animate-spin motion-reduce:animate-none" : ""
              }
              aria-hidden
            />
            {t("logs:refresh")}
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => setClearing(true)}
          disabled={logs.length === 0}
        >
          <Trash2 className="text-destructive" aria-hidden />
          {t("logs:clearLogs")}
        </Button>
      </PageHeader>

      <section className="space-y-2">
        <p className="text-sm text-muted-foreground">
          {t("logs:showingLogs", { count: logs.length, total: totalCount })}
          {lastFetch &&
            ` ${t("logs:lastUpdated", { timestamp: time(lastFetch) })}`}
        </p>
        <div
          role="region"
          aria-label={t("logs:title")}
          tabIndex={0}
          className="max-h-[70dvh] overflow-y-auto rounded-lg bg-neutral-950 p-2 font-mono text-xs text-neutral-300 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:p-3 sm:text-sm"
        >
          {logs.length === 0 ? (
            <p className="py-8 text-center font-sans text-neutral-400">
              {t(isLoading ? "logs:loadingLogs" : "logs:noLogsDisplay")}
            </p>
          ) : (
            <ol>
              {logs.map((log) => (
                <li
                  key={log.id}
                  className="flex flex-wrap items-baseline gap-x-3 rounded px-2 py-1 hover:bg-neutral-800"
                >
                  <time
                    dateTime={new Date(log.timestamp).toISOString()}
                    title={new Date(log.timestamp).toLocaleString(locale)}
                    className="shrink-0 text-xs text-neutral-400"
                  >
                    {time(log.timestamp)}
                  </time>
                  <span className="font-medium [overflow-wrap:anywhere] text-sky-300">
                    {log.serverName}
                  </span>
                  <span className="min-w-0 basis-full [overflow-wrap:anywhere] whitespace-pre-wrap lg:flex-1 lg:basis-0">
                    {log.message}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <Dialog open={clearing} onOpenChange={setClearing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("logs:clearAllLogs")}</DialogTitle>
            <DialogDescription>{t("logs:clearLogsConfirm")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setClearing(false)}>
              {t("common:cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void clear()}>
              {t("logs:clearLogs")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
