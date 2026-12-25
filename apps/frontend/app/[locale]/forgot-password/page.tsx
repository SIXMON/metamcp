"use client";

import { type FormEvent, useState } from "react";

import { AuthError, AuthHeading, AuthPage } from "@/components/auth-page";
import { Link } from "@/components/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTranslations } from "@/hooks/useTranslations";
import { authClient } from "@/lib/auth-client";
import { trpc } from "@/lib/trpc";

function ForgotPassword() {
  const { t, locale } = useTranslations();
  const canSend = trpc.frontend.config.getPasswordResetEnabled.useQuery();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setState("sending");
    setError("");
    const { error } = await authClient.requestPasswordReset({
      email,
      // Tells the language of the mail
      redirectTo: `/${locale}/reset-password`,
    });
    if (error) {
      setError(
        t(
          error.status === 429
            ? "auth:passwordReset.tooMany"
            : "auth:passwordReset.sendFailed",
        ),
      );
    }
    setState(error ? "idle" : "sent");
  };

  if (state === "sent") {
    return (
      <div role="status">
        <AuthHeading
          title={t("auth:passwordReset.sentTitle")}
          description={t("auth:passwordReset.sentDescription", { email })}
        />
      </div>
    );
  }
  if (canSend.data === false) {
    return (
      <AuthHeading
        title={t("auth:passwordReset.title")}
        description={t("auth:passwordReset.unavailable")}
      />
    );
  }
  return (
    <>
      <AuthHeading
        title={t("auth:passwordReset.title")}
        description={t("auth:passwordReset.description")}
      />
      {error && <AuthError>{error}</AuthError>}
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email">{t("auth:email")}</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            spellCheck={false}
            placeholder={t("auth:emailPlaceholder")}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </div>
        <Button
          type="submit"
          className="w-full"
          disabled={state === "sending" || canSend.isLoading}
        >
          {state === "sending"
            ? t("auth:passwordReset.sending")
            : t("auth:passwordReset.send")}
        </Button>
      </form>
    </>
  );
}

export default function ForgotPasswordPage() {
  const { t } = useTranslations();
  return (
    <AuthPage>
      <ForgotPassword />
      <p className="text-center text-sm">
        <Link href="/login" className="underline underline-offset-4">
          {t("auth:passwordReset.backToSignIn")}
        </Link>
      </p>
    </AuthPage>
  );
}
