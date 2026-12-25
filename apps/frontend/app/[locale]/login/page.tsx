"use client";

import { useSearchParams } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";

import { authErrorText } from "@/components/account/auth-errors";
import { TwoFactorCode } from "@/components/account/two-factor-code";
import { AuthError, AuthHeading, AuthPage } from "@/components/auth-page";
import { Link } from "@/components/link";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useRetryField } from "@/hooks/useRetryField";
import { useTranslations } from "@/hooks/useTranslations";
import { authClient } from "@/lib/auth-client";
import { getLocalizedPath } from "@/lib/i18n";
import { vanillaTrpcClient } from "@/lib/trpc";

// Codes a failed SSO callback redirects back with (`/login?error=<code>`).
const KNOWN_LOGIN_ERRORS = new Set([
  "account_disabled",
  "sso_no_matching_group",
  "sso_signup_disabled",
]);
const LOGIN_ERROR_ALIASES: Record<string, string> = {
  // better-auth's own code when sign-up through the provider is disabled
  signup_disabled: "sso_signup_disabled",
};

/**
 * A local path to go to after signing in (never another site). Browsers drop
 * tabs and line breaks from URLs ("/\t/evil.com" is "//evil.com"): resolve
 * the value like they do rather than only looking at its first characters.
 */
function safeCallbackUrl(value: string | null): string {
  if (!value?.startsWith("/")) return "/";
  try {
    const base = "http://local.invalid";
    const url = new URL(value, base);
    // Resolving "/.//evil.com" yields the path "//evil.com"
    if (url.origin !== base || url.pathname.startsWith("//")) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}

/** The ways in that administrators left open. */
interface SignInOptions {
  password: boolean;
  signUp: boolean;
  /** The SSO provider, if any */
  provider: string | null;
}

async function loadOptions(): Promise<SignInOptions> {
  const { config } = vanillaTrpcClient.frontend;
  const [signUpDisabled, passwordDisabled, providers] =
    await Promise.allSettled([
      config.getSignupDisabled.query(),
      config.getBasicAuthDisabled.query(),
      config.getAuthProviders.query(),
    ]);
  const isOff = (setting: PromiseSettledResult<boolean>) =>
    setting.status === "fulfilled" && setting.value;
  return {
    password: !isOff(passwordDisabled),
    signUp: !isOff(signUpDisabled),
    provider:
      (providers.status === "fulfilled" &&
        providers.value.find((provider) => provider.enabled)?.id) ||
      null,
  };
}

function SignIn() {
  const { t, locale } = useTranslations();
  const searchParams = useSearchParams();
  const [options, setOptions] = useState<SignInOptions>();
  const [askCode, setAskCode] = useState(false);
  const [notice, setNotice] = useState<string>();

  useEffect(() => {
    void loadOptions().then(setOptions);
  }, []);

  // Not always a page: an MCP client signs in through a route of the backend
  const asked = safeCallbackUrl(searchParams.get("callbackUrl"));
  const callbackUrl = asked === "/" ? getLocalizedPath("/", locale) : asked;
  // Everything is loaded again for whoever signs in
  const enter = () => window.location.assign(callbackUrl);

  if (askCode) {
    return (
      <SecondFactor
        onDone={enter}
        onRestart={(reason) => {
          setNotice(reason);
          setAskCode(false);
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <AuthHeading
        title={t("auth:signInToAccount")}
        description={
          options?.password === false ? undefined : t("auth:enterCredentials")
        }
      />
      {notice ? (
        <AuthError>{notice}</AuthError>
      ) : (
        <CallbackError code={searchParams.get("error")} />
      )}
      {!options ? (
        // What is offered depends on the settings: not guessed, then moved
        <div className="space-y-4" aria-busy>
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-10" />
        </div>
      ) : (
        <>
          {options.password && (
            <PasswordForm
              onDone={enter}
              onSecondFactor={() => {
                setNotice(undefined);
                setAskCode(true);
              }}
            />
          )}
          {!options.password && !options.provider && (
            <p className="rounded-md bg-muted/50 p-4 text-center text-sm text-muted-foreground">
              {t("auth:basicAuthDisabledMessage")}
            </p>
          )}
          {options.provider && (
            <>
              {options.password && (
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="flex-1 border-t" />
                  {t("auth:orContinueWith")}
                  <span className="flex-1 border-t" />
                </div>
              )}
              <SsoButton
                provider={options.provider}
                callbackUrl={callbackUrl}
                main={!options.password}
              />
            </>
          )}
          {options.signUp && (
            <p className="text-center text-sm">
              <span className="text-muted-foreground">
                {t("auth:noAccount")}{" "}
              </span>
              <Link href="/register" className="underline underline-offset-4">
                {t("auth:signUp")}
              </Link>
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Why SSO sent the person back here. */
function CallbackError({ code: given }: { code: string | null }) {
  const { t } = useTranslations();
  if (!given) return null;
  const code = LOGIN_ERROR_ALIASES[given] ?? given;
  const isKnown = KNOWN_LOGIN_ERRORS.has(code);
  return (
    <AuthError>
      <p>{t(`auth:loginErrors.${isKnown ? code : "generic"}`)}</p>
      {/* The code comes from the URL: only echo it back when it looks like
          one, so a crafted link cannot display arbitrary text here */}
      {!isKnown && /^[\w'-]{1,64}$/.test(code) && (
        <p className="mt-1 font-mono text-xs opacity-80">
          {t("auth:loginErrors.code", { code })}
        </p>
      )}
    </AuthError>
  );
}

function PasswordForm({
  onDone,
  onSecondFactor,
}: {
  onDone: () => void;
  onSecondFactor: () => void;
}) {
  const { t } = useTranslations();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const passwordField = useRetryField(!!error, busy);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const { data, error: refusal } = await authClient.signIn.email({
        email,
        password,
      });
      if (refusal) {
        setError(refusal.message || t("auth:signInError"));
      } else if (data && "twoFactorRedirect" in data) {
        onSecondFactor();
        return;
      } else {
        // Still busy: the page is about to change
        onDone();
        return;
      }
    } catch {
      setError(t("auth:signInError"));
    }
    setBusy(false);
  };

  return (
    <form onSubmit={signIn} className="space-y-4">
      {error && <AuthError>{error}</AuthError>}
      <div className="space-y-2">
        <Label htmlFor="email">{t("auth:email")}</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          spellCheck={false}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
          disabled={busy}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="password">{t("auth:password")}</Label>
        <Input
          ref={passwordField}
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
          disabled={busy}
        />
        <p className="text-right text-sm">
          <Link
            href="/forgot-password"
            className="text-muted-foreground underline-offset-4 hover:underline"
          >
            {t("auth:forgotPassword")}
          </Link>
        </p>
      </div>
      <Button type="submit" className="w-full" disabled={busy}>
        {t(busy ? "auth:signingIn" : "auth:signIn")}
      </Button>
    </form>
  );
}

/** The password was right: a code is asked for too. */
function SecondFactor({
  onDone,
  onRestart,
}: {
  onDone: () => void;
  onRestart: (reason?: string) => void;
}) {
  const { t } = useTranslations();
  const [kind, setKind] = useState<"app" | "backup">("app");
  const [trustDevice, setTrustDevice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const verify = async (code: string) => {
    setBusy(true);
    setError(undefined);
    try {
      const { twoFactor } = authClient;
      const { error: refusal } = await (kind === "app"
        ? twoFactor.verifyTotp({ code, trustDevice })
        : twoFactor.verifyBackupCode({ code, trustDevice }));
      if (!refusal) {
        onDone();
        return;
      }
      const reason = authErrorText(refusal, t);
      if (
        refusal.code === "INVALID_TWO_FACTOR_COOKIE" ||
        refusal.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"
      ) {
        onRestart(reason);
        return;
      }
      setError(reason);
    } catch {
      setError(t("account:errors.generic"));
    }
    setBusy(false);
  };

  return (
    <div className="space-y-6">
      <AuthHeading
        title={t("account:twoFactor.signInTitle")}
        description={t(
          kind === "app"
            ? "account:twoFactor.signInApp"
            : "account:twoFactor.signInBackup",
        )}
      />
      <TwoFactorCode
        key={kind}
        kind={kind}
        error={error}
        busy={busy}
        submitLabel={t(busy ? "auth:signingIn" : "auth:signIn")}
        onSubmit={verify}
      >
        <div className="flex items-start gap-3">
          <Checkbox
            id="trust-device"
            checked={trustDevice}
            onCheckedChange={(on) => setTrustDevice(on === true)}
            disabled={busy}
            className="mt-0.5"
          />
          <Label
            htmlFor="trust-device"
            className="cursor-pointer leading-snug font-normal"
          >
            {t("account:twoFactor.trustDevice")}
          </Label>
        </div>
      </TwoFactorCode>
      <div className="flex flex-col items-center gap-1 text-sm">
        <Button
          variant="link"
          onClick={() => {
            setError(undefined);
            setKind(kind === "app" ? "backup" : "app");
          }}
        >
          {t(
            kind === "app"
              ? "account:twoFactor.useBackup"
              : "account:twoFactor.useApp",
          )}
        </Button>
        <Button
          variant="link"
          className="text-muted-foreground"
          onClick={() => onRestart()}
        >
          {t("auth:passwordReset.backToSignIn")}
        </Button>
      </div>
    </div>
  );
}

function SsoButton({
  provider,
  callbackUrl,
  main,
}: {
  provider: string;
  callbackUrl: string;
  /** The only way in */
  main: boolean;
}) {
  const { t } = useTranslations();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const signIn = async () => {
    setError(undefined);
    setBusy(true);
    try {
      const { error: refusal } = await authClient.signIn.social({
        provider,
        callbackURL: callbackUrl,
      });
      if (refusal) setError(refusal.message || t("auth:oidcSignInError"));
    } catch {
      setError(t("auth:oidcSignInError"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && <AuthError>{error}</AuthError>}
      <Button
        variant={main ? "default" : "outline"}
        className="w-full"
        onClick={() => void signIn()}
        disabled={busy}
      >
        {t(busy ? "auth:signingIn" : "auth:signInWithOidc")}
      </Button>
    </div>
  );
}

export default function LoginPage() {
  return (
    <AuthPage>
      <SignIn />
    </AuthPage>
  );
}
