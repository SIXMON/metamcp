"use client";

import { ShieldCheck, ShieldOff } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import { AuthError } from "@/components/auth-page";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTranslations } from "@/hooks/useTranslations";
import { authClient } from "@/lib/auth-client";
import { type RouterOutputs, trpc } from "@/lib/trpc";

import { AccountSection } from "./account-section";
import { authErrorText } from "./auth-errors";
import { BackupCodes } from "./backup-codes";
import { PasswordField } from "./password-field";
import { QrCode } from "./qr-code";
import { TwoFactorCode } from "./two-factor-code";

type Account = RouterOutputs["frontend"]["account"]["get"];
type Action = "enable" | "disable" | "renewCodes";

/** Under this, someone is about to run out of backup codes. */
const FEW_CODES = 3;

export function TwoFactorSection({ account }: { account: Account }) {
  const { t } = useTranslations();
  const [action, setAction] = useState<Action>();
  const codesLeft = account.backupCodesLeft ?? 0;

  return (
    <AccountSection
      title={t("account:twoFactor.title")}
      description={t("account:twoFactor.description")}
    >
      {!account.hasPassword ? (
        <p className="text-sm">{t("account:twoFactor.ssoOnly")}</p>
      ) : (
        <div className="space-y-4">
          {account.twoFactorEnabled ? (
            <div className="space-y-2">
              <StatusChip tone="good" icon={ShieldCheck}>
                {t("account:twoFactor.on")}
              </StatusChip>
              <p
                className={
                  codesLeft < FEW_CODES
                    ? "text-sm text-tone-danger"
                    : "text-sm text-muted-foreground"
                }
              >
                {t("account:twoFactor.codesLeft", { count: codesLeft })}
              </p>
            </div>
          ) : (
            <StatusChip tone="quiet" icon={ShieldOff}>
              {t("account:twoFactor.off")}
            </StatusChip>
          )}
          {account.hasSso && (
            <p className="text-sm text-muted-foreground">
              {t("account:twoFactor.ssoToo")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {account.twoFactorEnabled ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => setAction("renewCodes")}
                >
                  {t("account:twoFactor.renewCodes")}
                </Button>
                <Button
                  variant="outline"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setAction("disable")}
                >
                  {t("account:twoFactor.disable")}
                </Button>
              </>
            ) : (
              <Button onClick={() => setAction("enable")}>
                {t("account:twoFactor.enable")}
              </Button>
            )}
          </div>
        </div>
      )}
      <Dialog
        open={!!action}
        onOpenChange={(open) => !open && setAction(undefined)}
      >
        {action && (
          <TwoFactorDialog
            key={action}
            action={action}
            onDone={() => setAction(undefined)}
          />
        )}
      </Dialog>
    </AccountSection>
  );
}

/** Asks for the password, then goes through the steps of the action. */
function TwoFactorDialog({
  action,
  onDone,
}: {
  action: Action;
  onDone: () => void;
}) {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ uri: string; codes: string[] }>();
  const [codes, setCodes] = useState<string[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const step = codes ? "codes" : setup ? "app" : "password";

  const run = async (request: () => Promise<string | undefined>) => {
    setBusy(true);
    setError(undefined);
    try {
      setError(await request());
    } catch {
      setError(t("account:errors.generic"));
    } finally {
      void utils.frontend.account.get.invalidate();
      setBusy(false);
    }
  };

  const confirmPassword = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      if (action === "enable") {
        const { data, error } = await authClient.twoFactor.enable({ password });
        if (error) return authErrorText(error, t);
        if (data.method === "totp") {
          setSetup({ uri: data.totpURI, codes: data.backupCodes });
        }
      } else if (action === "renewCodes") {
        const { data, error } = await authClient.twoFactor.generateBackupCodes({
          password,
        });
        if (error) return authErrorText(error, t);
        setCodes(data.backupCodes);
      } else {
        const { error } = await authClient.twoFactor.disable({ password });
        if (error) return authErrorText(error, t);
        toast.success(t("account:twoFactor.disabled"));
        onDone();
      }
    });
  };

  const confirmCode = (code: string) =>
    run(async () => {
      const { error } = await authClient.twoFactor.verifyTotp({ code });
      if (error) return authErrorText(error, t);
      toast.success(t("account:twoFactor.enabled"));
      setCodes(setup!.codes);
    });

  return (
    <DialogContent
      className="max-h-[90dvh] overflow-y-auto"
      // Backup codes are shown once: a click beside must not lose them
      onInteractOutside={(event) =>
        step !== "password" && event.preventDefault()
      }
    >
      <DialogHeader>
        <DialogTitle>
          {t(
            step === "codes"
              ? "account:twoFactor.codesTitle"
              : `account:twoFactor.${action}`,
          )}
        </DialogTitle>
        <DialogDescription>
          {t(
            step === "codes"
              ? "account:twoFactor.codesHelp"
              : step === "app"
                ? "account:twoFactor.scan"
                : `account:twoFactor.${action}Help`,
          )}
        </DialogDescription>
      </DialogHeader>
      {step === "codes" ? (
        <BackupCodes codes={codes!} onDone={onDone} />
      ) : step === "app" ? (
        <div className="space-y-4">
          <QrCode text={setup!.uri} label={t("account:twoFactor.qrCode")} />
          <details className="text-sm">
            <summary className="cursor-pointer underline-offset-4 hover:underline">
              {t("account:twoFactor.cannotScan")}
            </summary>
            <code className="mt-2 block rounded-md border bg-muted/50 p-3 font-mono text-sm break-all select-all">
              {new URL(setup!.uri).searchParams.get("secret")}
            </code>
          </details>
          <TwoFactorCode
            kind="app"
            error={error}
            busy={busy}
            submitLabel={t("account:twoFactor.enable")}
            onSubmit={confirmCode}
          />
        </div>
      ) : (
        <form onSubmit={confirmPassword} className="space-y-4">
          {error && <AuthError>{error}</AuthError>}
          <PasswordField
            value={password}
            onChange={setPassword}
            refused={!!error}
            disabled={busy}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onDone}>
              {t("common:cancel")}
            </Button>
            <Button
              type="submit"
              variant={action === "disable" ? "destructive" : "default"}
              disabled={busy}
            >
              {t(
                action === "disable"
                  ? "account:twoFactor.disable"
                  : "account:twoFactor.continue",
              )}
            </Button>
          </DialogFooter>
        </form>
      )}
    </DialogContent>
  );
}
