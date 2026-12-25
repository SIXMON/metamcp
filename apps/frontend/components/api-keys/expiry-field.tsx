"use client";

import { useId, useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTranslations } from "@/hooks/useTranslations";
import { dayIn, dayOf, endOfDay } from "@/lib/expiry";

const PERIODS = [30, 90, 365] as const;

/** Until when a key works: always, for a while, or up to a day. */
export function ExpiryField({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (expiresAt: string | null) => void;
}) {
  const { t, locale } = useTranslations();
  const id = useId();
  const [choice, setChoice] = useState(value ? "date" : "never");

  const choose = (next: string) => {
    setChoice(next);
    if (next === "never") onChange(null);
    else if (next === "date") onChange(value ?? endOfDay(dayIn(30)));
    else onChange(endOfDay(dayIn(Number(next))));
  };

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t("api-keys:expiry.label")}</Label>
      <div className="flex flex-wrap gap-2">
        <Select value={choice} onValueChange={choose}>
          <SelectTrigger id={id} className="min-w-44 flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="never">{t("api-keys:expiry.never")}</SelectItem>
            {PERIODS.map((days) => (
              <SelectItem key={days} value={String(days)}>
                {t("api-keys:expiry.days", { count: days })}
              </SelectItem>
            ))}
            <SelectItem value="date">{t("api-keys:expiry.date")}</SelectItem>
          </SelectContent>
        </Select>
        {choice === "date" && (
          <Input
            type="date"
            aria-label={t("api-keys:expiry.lastDay")}
            className="w-44 flex-1"
            min={dayIn(0)}
            value={value ? dayOf(value) : ""}
            onChange={(event) => onChange(endOfDay(event.target.value))}
          />
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {value
          ? t("api-keys:expiry.until", {
              date: new Date(value).toLocaleDateString(locale, {
                dateStyle: "long",
              }),
            })
          : t("api-keys:expiry.neverHelp")}
      </p>
    </div>
  );
}
