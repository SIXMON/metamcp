"use client";

import { type KeyboardEvent, useId, useState } from "react";

import { useTranslations } from "@/hooks/useTranslations";
import { axisTicks, type Usage } from "@/lib/usage";
import { cn } from "@/lib/utils";

type Bucket = Usage["series"][number];

const SUCCESS = "bg-primary";
const ERROR = "bg-destructive";
const MAX_LABELS = 6;

/** Successful and failed calls per hour or day, stacked. */
export function CallsChart({
  series,
  hourly,
}: {
  series: Bucket[];
  hourly: boolean;
}) {
  const { t, locale } = useTranslations();
  const titleId = useId();
  const [active, setActive] = useState<number | null>(null);

  const ticks = axisTicks(Math.max(...series.map(({ calls }) => calls)));
  const top = ticks.at(-1)!;
  const number = new Intl.NumberFormat(locale);
  const axisNumber = new Intl.NumberFormat(locale, {
    notation: top >= 10_000 ? "compact" : "standard",
  });
  const label = new Intl.DateTimeFormat(
    locale,
    hourly ? { timeStyle: "short" } : { day: "numeric", month: "short" },
  );
  const fullLabel = new Intl.DateTimeFormat(
    locale,
    hourly
      ? { dateStyle: "medium", timeStyle: "short" }
      : { dateStyle: "full" },
  );
  const labelStep = Math.ceil(series.length / MAX_LABELS);
  const bucket = active === null ? undefined : series[active];

  const onKeyDown = (event: KeyboardEvent) => {
    const last = series.length - 1;
    const target = {
      ArrowLeft: Math.max(0, (active ?? last + 1) - 1),
      ArrowRight: Math.min(last, (active ?? last) + 1),
      Home: 0,
      End: last,
      Escape: null,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    setActive(target);
  };

  return (
    <section
      aria-labelledby={titleId}
      className="rounded-xl border bg-card p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 id={titleId} className="font-semibold">
          {t(hourly ? "usage:chart.perHour" : "usage:chart.perDay")}
        </h2>
        <ul className="flex gap-4 text-sm text-muted-foreground">
          <Legend color={SUCCESS} text={t("usage:chart.succeeded")} />
          <Legend color={ERROR} text={t("usage:chart.failed")} />
        </ul>
      </div>

      <div
        role="group"
        tabIndex={0}
        aria-label={t("usage:chart.keyboard")}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
        className="mt-6 flex gap-2 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <div
          aria-hidden
          className="flex h-48 flex-col-reverse justify-between text-right text-xs text-muted-foreground tabular-nums"
        >
          {ticks.map((tick) => (
            <span key={tick} className="-my-2 leading-4">
              {axisNumber.format(tick)}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative h-48">
            <div
              aria-hidden
              className="absolute inset-0 flex flex-col-reverse justify-between"
            >
              {ticks.map((tick) => (
                <div key={tick} className="h-px bg-border" />
              ))}
            </div>
            <div aria-hidden className="absolute inset-0 flex">
              {series.map(({ start, calls, errors }, index) => (
                <div
                  key={new Date(start).getTime()}
                  onPointerEnter={() => setActive(index)}
                  onPointerDown={() => setActive(index)}
                  className={cn(
                    "flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5 px-px",
                    index === active && "bg-foreground/5",
                  )}
                >
                  <Bar
                    value={errors}
                    top={top}
                    className={cn(ERROR, "rounded-t")}
                  />
                  <Bar
                    value={calls - errors}
                    top={top}
                    className={cn(SUCCESS, errors === 0 && "rounded-t")}
                  />
                </div>
              ))}
            </div>
            {bucket && (
              <Tooltip position={(active! + 0.5) / series.length}>
                <p className="text-muted-foreground">
                  {fullLabel.format(new Date(bucket.start))}
                </p>
                <TooltipRow
                  color={SUCCESS}
                  value={number.format(bucket.calls - bucket.errors)}
                  text={t("usage:chart.succeeded")}
                />
                <TooltipRow
                  color={ERROR}
                  value={number.format(bucket.errors)}
                  text={t("usage:chart.failed")}
                />
              </Tooltip>
            )}
          </div>
          <div
            aria-hidden
            className="mt-2 flex h-4 text-xs text-muted-foreground"
          >
            {series.map(({ start }, index) => (
              <span
                key={new Date(start).getTime()}
                className="flex min-w-0 flex-1 justify-center whitespace-nowrap"
              >
                {/* Away from both edges, where a date would be cut */}
                {(series.length - 1 - index) % labelStep ===
                  Math.floor(labelStep / 2) && label.format(new Date(start))}
              </span>
            ))}
          </div>
        </div>
      </div>
      <p role="status" className="sr-only">
        {bucket &&
          `${fullLabel.format(new Date(bucket.start))}: ${number.format(bucket.calls - bucket.errors)} ${t("usage:chart.succeeded")}, ${number.format(bucket.errors)} ${t("usage:chart.failed")}`}
      </p>

      <details className="mt-3 text-sm">
        <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
          {t("usage:chart.asTable")}
        </summary>
        <div className="mt-2 max-h-64 overflow-auto rounded-md border">
          <table className="w-full tabular-nums">
            <caption className="sr-only">
              {t(hourly ? "usage:chart.perHour" : "usage:chart.perDay")}
            </caption>
            <thead className="sticky top-0 bg-muted text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  {t("usage:chart.time")}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t("usage:chart.succeeded")}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t("usage:chart.failed")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {series.map(({ start, calls, errors }) => (
                <tr key={new Date(start).getTime()}>
                  <th scope="row" className="px-3 py-1.5 text-left font-normal">
                    {fullLabel.format(new Date(start))}
                  </th>
                  <td className="px-3 py-1.5 text-right">
                    {number.format(calls - errors)}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    {number.format(errors)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function Legend({ color, text }: { color: string; text: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden className={cn("size-2.5 rounded-xs", color)} />
      {text}
    </li>
  );
}

/** One part of a column; the smallest value still shows. */
function Bar({
  value,
  top,
  className,
}: {
  value: number;
  top: number;
  className: string;
}) {
  if (value === 0) return null;
  return (
    <div
      className={cn("min-h-0.5 w-full max-w-6 shrink-0", className)}
      style={{ height: `calc(${(value / top) * 100}% - 1px)` }}
    />
  );
}

/** Beside the column, on the side with more room. */
function Tooltip({
  position,
  children,
}: {
  position: number;
  children: React.ReactNode;
}) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute top-0 z-10 w-max max-w-56 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
      style={
        position > 0.5
          ? { right: `calc(${(1 - position) * 100}% + 1.25rem)` }
          : { left: `calc(${position * 100}% + 1.25rem)` }
      }
    >
      {children}
    </div>
  );
}

function TooltipRow({
  color,
  value,
  text,
}: {
  color: string;
  value: string;
  text: string;
}) {
  return (
    <p className="mt-1 flex items-center gap-2">
      <span className={cn("h-0.5 w-3 rounded-full", color)} />
      <span className="font-semibold tabular-nums">{value}</span>
      <span className="text-muted-foreground">{text}</span>
    </p>
  );
}
