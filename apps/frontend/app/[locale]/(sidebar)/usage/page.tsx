"use client";

import type { UsagePeriod } from "@repo/zod-types";
import { keepPreviousData } from "@tanstack/react-query";
import { ChartColumn } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { CallsChart } from "@/components/usage/calls-chart";
import { ToolsTable } from "@/components/usage/tools-table";
import { UnusedTools } from "@/components/usage/unused-tools";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";
import { errorRate, formatDuration, formatRate, type Usage } from "@/lib/usage";
import { cn } from "@/lib/utils";

const PERIODS: UsagePeriod[] = ["24h", "7d", "30d", "90d"];
const ALL = "all";

export default function UsagePage() {
  const { t, locale } = useTranslations();
  const [period, setPeriod] = useState<UsagePeriod>("30d");
  const [namespaceUuid, setNamespaceUuid] = useState(ALL);
  const { data, error, isPlaceholderData, refetch } =
    trpc.frontend.mcpRequestAuditLogs.usage.useQuery(
      {
        period,
        namespaceUuid: namespaceUuid === ALL ? undefined : namespaceUuid,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      { placeholderData: keepPreviousData },
    );

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <ChartColumn className="size-8 shrink-0 text-primary" aria-hidden />
        <div>
          <h1 className="text-3xl font-bold tracking-tight">
            {t("usage:title")}
          </h1>
          <p className="text-muted-foreground">
            {t(
              data?.everyone === false
                ? "usage:descriptionOwn"
                : "usage:description",
            )}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div
          role="group"
          aria-label={t("usage:period")}
          className="flex rounded-md border p-0.5"
        >
          {PERIODS.map((name) => (
            <Button
              key={name}
              size="sm"
              variant={name === period ? "secondary" : "ghost"}
              aria-pressed={name === period}
              onClick={() => setPeriod(name)}
            >
              {t(`usage:periods.${name}`)}
            </Button>
          ))}
        </div>
        {(data?.namespaces.length ?? 0) > 1 && (
          <Select value={namespaceUuid} onValueChange={setNamespaceUuid}>
            <SelectTrigger
              aria-label={t("usage:namespace")}
              className="w-full sm:w-64"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("usage:allNamespaces")}</SelectItem>
              {data?.namespaces.map(({ uuid, name }) => (
                <SelectItem key={uuid} value={uuid}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {data ? (
        <div
          aria-busy={isPlaceholderData}
          className={cn(
            "space-y-8 transition-opacity motion-reduce:transition-none",
            isPlaceholderData && "opacity-60",
          )}
        >
          <Statistics data={data} period={period} locale={locale} />
        </div>
      ) : error ? (
        <Message title={t("usage:loadError")} text={error.message}>
          <Button variant="outline" onClick={() => refetch()}>
            {t("usage:retry")}
          </Button>
        </Message>
      ) : (
        <div className="space-y-4">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-80 w-full rounded-xl" />
        </div>
      )}
    </div>
  );
}

function Statistics({
  data,
  period,
  locale,
}: {
  data: Usage;
  period: UsagePeriod;
  locale: string;
}) {
  const { t } = useTranslations();
  const since = data.recordedSince && new Date(data.recordedSince);
  const start = new Date(data.series[0]!.start);
  return (
    <>
      {data.summary.calls === 0 ? (
        <Message
          title={t("usage:empty.title")}
          text={t("usage:empty.description")}
        />
      ) : (
        <>
          <div className="space-y-2">
            <Summary data={data} period={period} locale={locale} />
            {since && since > start && (
              <p className="text-sm text-muted-foreground">
                {t("usage:recordedSince", {
                  date: new Intl.DateTimeFormat(locale, {
                    dateStyle: "long",
                  }).format(since),
                })}
              </p>
            )}
          </div>
          <CallsChart series={data.series} hourly={period === "24h"} />
          <ToolsTable tools={data.tools} />
        </>
      )}
      <UnusedTools namespaces={data.unused} everyone={data.everyone} />
    </>
  );
}

function Summary({
  data: { summary, previous },
  period,
  locale,
}: {
  data: Usage;
  period: UsagePeriod;
  locale: string;
}) {
  const { t } = useTranslations();
  const titleId = useId();
  const signed = (value: number, options: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(locale, {
      ...options,
      signDisplay: "exceptZero",
    }).format(value);
  const compared = (change: string) =>
    `${change} ${t(`usage:previous.${period}`)}`;
  const comparable = previous && previous.calls > 0 ? previous : null;

  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId} className="sr-only">
        {t("usage:summary.title")}
      </h2>
      <dl className="grid gap-px overflow-hidden rounded-xl border bg-border grid-cols-2 xl:grid-cols-4">
        <Figure
          label={t("usage:summary.calls")}
          value={new Intl.NumberFormat(locale).format(summary.calls)}
          note={
            comparable &&
            compared(
              signed(summary.calls / comparable.calls - 1, {
                style: "percent",
                maximumFractionDigits: 0,
              }),
            )
          }
        />
        <Figure
          label={t("usage:summary.errorRate")}
          value={formatRate(errorRate(summary), locale)}
          note={
            comparable &&
            compared(
              t("usage:summary.points", {
                points: signed(
                  (errorRate(summary) - errorRate(comparable)) * 100,
                  { maximumFractionDigits: 1 },
                ),
              }),
            )
          }
        />
        <Figure
          label={t("usage:summary.median")}
          value={formatDuration(summary.medianMs, locale)}
          note={t("usage:summary.medianHint")}
        />
        <Figure
          label={t("usage:summary.p95")}
          value={formatDuration(summary.p95Ms, locale)}
          note={t("usage:summary.p95Hint")}
        />
      </dl>
    </section>
  );
}

function Figure({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string | null;
}) {
  return (
    <div className="bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-3xl font-semibold tracking-tight">{value}</dd>
      {note && (
        <dd className="mt-1 text-xs text-pretty text-muted-foreground">
          {note}
        </dd>
      )}
    </div>
  );
}

function Message({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-12 text-center">
      <ChartColumn className="size-10 text-muted-foreground" aria-hidden />
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="max-w-md text-sm text-pretty text-muted-foreground">
        {text}
      </p>
      {children}
    </div>
  );
}
