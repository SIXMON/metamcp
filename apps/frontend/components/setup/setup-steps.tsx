"use client";

import { Check } from "lucide-react";

import { useTranslations } from "@/hooks/useTranslations";
import { cn } from "@/lib/utils";

export const SETUP_STEPS = ["server", "check", "publish", "connect"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** Where someone is in the setup. */
export function SetupSteps({ current }: { current: SetupStep }) {
  const { t } = useTranslations();
  const position = SETUP_STEPS.indexOf(current);
  return (
    <ol className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      {SETUP_STEPS.map((step, index) => {
        const done = index < position;
        return (
          <li
            key={step}
            aria-current={index === position ? "step" : undefined}
            className={cn(
              "flex items-center gap-2",
              index === position ? "font-medium" : "text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "grid size-6 place-items-center rounded-full border text-xs tabular-nums",
                index === position &&
                  "border-primary bg-primary text-primary-foreground",
                done && "border-tone-sso/25 bg-tone-sso/10 text-tone-sso",
              )}
              aria-hidden
            >
              {done ? <Check className="size-3.5" /> : index + 1}
            </span>
            {t(`home:wizard.steps.${step}`)}
          </li>
        );
      })}
    </ol>
  );
}
