"use client";

import { type ReactNode, useId } from "react";

import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** A setting that is on or off, and what it changes. */
export function SettingSwitch({
  label,
  help,
  checked,
  onChange,
  disabled,
  className,
}: {
  label: ReactNode;
  help?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("flex items-start justify-between gap-4", className)}>
      <div className="space-y-1">
        <label htmlFor={id} className="cursor-pointer text-sm font-medium">
          {label}
        </label>
        {help && (
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            {help}
          </p>
        )}
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-describedby={help ? `${id}-help` : undefined}
        className="mt-0.5"
      />
    </div>
  );
}
