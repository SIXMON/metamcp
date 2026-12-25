"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const TONES = {
  update: "text-tone-editor bg-tone-editor/10 border-tone-editor/25",
  good: "text-tone-sso bg-tone-sso/10 border-tone-sso/25",
  review: "text-tone-admin bg-tone-admin/10 border-tone-admin/25",
  danger: "text-tone-danger bg-tone-danger/10 border-tone-danger/25",
  quiet: "text-muted-foreground bg-muted border-border",
} as const;

export type Tone = keyof typeof TONES;

/** A state, with an explanation reachable with the keyboard when it has one. */
export function StatusChip({
  tone,
  icon: Icon,
  spin,
  hint,
  children,
}: {
  tone: Tone;
  icon: LucideIcon;
  spin?: boolean;
  hint?: string | null;
  children: ReactNode;
}) {
  const className = cn(
    "inline-flex min-h-6 w-fit items-center gap-1 rounded-md border px-2 py-0.5 text-left text-xs font-medium whitespace-nowrap",
    TONES[tone],
  );
  const content = (
    <>
      <Icon
        className={cn(
          "size-3.5 shrink-0",
          spin && "animate-spin motion-reduce:animate-none",
        )}
        aria-hidden
      />
      {children}
    </>
  );
  if (!hint) return <span className={className}>{content}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className={cn(className, "cursor-help")}>
          {content}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-80 whitespace-pre-line">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}
