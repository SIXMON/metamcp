"use client";

import { type FormEvent, type ReactNode, useId, useState } from "react";

import { AuthError } from "@/components/auth-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRetryField } from "@/hooks/useRetryField";
import { useTranslations } from "@/hooks/useTranslations";

/** Asks for a code of the authenticator app, or for a backup code. */
export function TwoFactorCode({
  kind,
  error,
  busy,
  submitLabel,
  onSubmit,
  children,
}: {
  kind: "app" | "backup";
  error?: string;
  busy: boolean;
  submitLabel: string;
  onSubmit: (code: string) => void;
  /** Options, between the code and the button */
  children?: ReactNode;
}) {
  const { t } = useTranslations();
  const id = useId();
  const [code, setCode] = useState("");
  const field = useRetryField(!!error, busy);
  const isApp = kind === "app";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(code.replace(/\s/g, ""));
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <AuthError>{error}</AuthError>}
      <div className="space-y-2">
        <Label htmlFor={id}>
          {t(
            isApp
              ? "account:twoFactor.appCode"
              : "account:twoFactor.backupCode",
          )}
        </Label>
        <Input
          ref={field}
          id={id}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          inputMode={isApp ? "numeric" : "text"}
          autoComplete="one-time-code"
          pattern={isApp ? "[0-9 ]{6,7}" : undefined}
          placeholder={isApp ? "123456" : "xxxxx-xxxxx"}
          spellCheck={false}
          autoCapitalize="none"
          className="font-mono tracking-widest"
          disabled={busy}
          autoFocus
          required
        />
      </div>
      {children}
      <Button type="submit" className="w-full" disabled={busy}>
        {submitLabel}
      </Button>
    </form>
  );
}
