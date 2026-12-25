"use client";

import { type FormEvent, useEffect, useState } from "react";

import { AuthError, AuthHeading, AuthPage } from "@/components/auth-page";
import { Link } from "@/components/link";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NewPasswordInput } from "@/components/ui/new-password-input";
import { useTranslations } from "@/hooks/useTranslations";
import { authClient } from "@/lib/auth-client";

/** Reached from the mail: /reset-password#token=... */
export default function ResetPasswordPage() {
  const { t } = useTranslations();
  // Undefined until the address is read, in the browser
  const [token, setToken] = useState<string | null>();
  const [password, setPassword] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "done">("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    setToken(
      new URLSearchParams(window.location.hash.slice(1)).get("token") || null,
    );
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!token) return;
    setState("saving");
    setError("");
    const { error } = await authClient.resetPassword({
      newPassword: password,
      token,
    });
    setState(error ? "idle" : "done");
    if (error?.code === "INVALID_TOKEN") setToken(null);
    else if (error) setError(t("auth:passwordReset.saveFailed"));
  };

  const link = (href: string, text: string) => (
    <p className="text-center text-sm">
      <Link href={href} className="underline underline-offset-4">
        {text}
      </Link>
    </p>
  );

  if (state === "done") {
    return (
      <AuthPage>
        <div role="status">
          <AuthHeading
            title={t("auth:passwordReset.doneTitle")}
            description={t("auth:passwordReset.doneDescription")}
          />
        </div>
        {link("/login", t("auth:signIn"))}
      </AuthPage>
    );
  }

  return (
    <AuthPage>
      <AuthHeading
        title={t("auth:passwordReset.chooseTitle")}
        description={token ? t("auth:passwordReset.chooseDescription") : ""}
      />
      {token === null && (
        <>
          <AuthError>{t("auth:passwordReset.invalidLink")}</AuthError>
          {link("/forgot-password", t("auth:passwordReset.askAgain"))}
        </>
      )}
      {error && <AuthError>{error}</AuthError>}
      {token && (
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="new-password">
              {t("auth:passwordReset.newPassword")}
            </Label>
            <p id="new-password-hint" className="text-xs text-muted-foreground">
              {t("auth:passwordReset.hint")}
            </p>
            <NewPasswordInput
              id="new-password"
              value={password}
              onChange={setPassword}
              aria-describedby="new-password-hint"
            />
          </div>
          <Button
            type="submit"
            className="w-full"
            disabled={state === "saving"}
          >
            {state === "saving"
              ? t("auth:passwordReset.saving")
              : t("auth:passwordReset.save")}
          </Button>
        </form>
      )}
    </AuthPage>
  );
}
