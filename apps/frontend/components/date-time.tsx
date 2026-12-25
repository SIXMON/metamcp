"use client";

import { useTranslations } from "@/hooks/useTranslations";
import { relativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";

/** "3 days ago", with the exact time on hover and for screen readers. */
export function RelativeTime({
  date,
  className,
}: {
  date: string | Date;
  className?: string;
}) {
  const { locale } = useTranslations();
  const time = new Date(date);
  return (
    <time
      dateTime={time.toISOString()}
      title={time.toLocaleString(locale)}
      className={cn("whitespace-nowrap", className)}
    >
      {relativeTime(time, locale)}
    </time>
  );
}

/** The day, with the time on hover. */
export function ShortDate({
  date,
  className,
}: {
  date: string | Date;
  className?: string;
}) {
  const { locale } = useTranslations();
  const time = new Date(date);
  return (
    <time
      dateTime={time.toISOString()}
      title={time.toLocaleString(locale)}
      className={cn("whitespace-nowrap", className)}
    >
      {time.toLocaleDateString(locale, { dateStyle: "medium" })}
    </time>
  );
}
