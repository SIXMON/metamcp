"use client";

import { useId } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRetryField } from "@/hooks/useRetryField";
import { useTranslations } from "@/hooks/useTranslations";

/** The password in use, asked again before something sensitive. */
export function PasswordField({
  value,
  onChange,
  refused = false,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  refused?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslations();
  const id = useId();
  const field = useRetryField(refused, disabled);
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{t("account:password.current")}</Label>
      <Input
        ref={field}
        id={id}
        type="password"
        autoComplete="current-password"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        required
      />
    </div>
  );
}
