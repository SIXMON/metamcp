"use client";

import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import { AuthError } from "@/components/auth-page";
import { SettingSwitch } from "@/components/setting-switch";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NewPasswordInput } from "@/components/ui/new-password-input";
import { useTranslations } from "@/hooks/useTranslations";
import { authClient } from "@/lib/auth-client";
import { trpc } from "@/lib/trpc";

import { AccountSection } from "./account-section";
import { authErrorText } from "./auth-errors";
import { PasswordField } from "./password-field";

export function PasswordSection() {
  const { t } = useTranslations();
  const [open, setOpen] = useState(false);
  return (
    <AccountSection
      title={t("account:password.title")}
      description={t("account:password.description")}
    >
      <Button variant="outline" onClick={() => setOpen(true)}>
        {t("account:password.change")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("account:password.change")}</DialogTitle>
            <DialogDescription>{t("account:password.keys")}</DialogDescription>
          </DialogHeader>
          <PasswordForm onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </AccountSection>
  );
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  const revokeOthers = trpc.frontend.account.revokeOthers.useMutation();
  const [current, setCurrent] = useState("");
  const [chosen, setChosen] = useState("");
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    try {
      const { error: refusal } = await authClient.changePassword({
        currentPassword: current,
        newPassword: chosen,
      });
      if (refusal) {
        setError(authErrorText(refusal, t));
        return;
      }
      if (signOutOthers) await revokeOthers.mutateAsync();
      toast.success(t("account:password.changed"));
      onDone();
    } catch {
      setError(t("account:errors.generic"));
    } finally {
      void utils.frontend.account.get.invalidate();
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4">
      {error && <AuthError>{error}</AuthError>}
      <PasswordField
        value={current}
        onChange={setCurrent}
        refused={!!error}
        disabled={saving}
      />
      <div className="space-y-2">
        <Label htmlFor="new-password">
          {t("auth:passwordReset.newPassword")}
        </Label>
        <NewPasswordInput
          id="new-password"
          value={chosen}
          onChange={setChosen}
          disabled={saving}
          aria-describedby="new-password-hint"
        />
        <p id="new-password-hint" className="text-xs text-muted-foreground">
          {t("auth:passwordReset.hint")}
        </p>
      </div>
      <SettingSwitch
        label={t("account:access.signOutOthers")}
        help={t("account:password.signOutOthersHelp")}
        checked={signOutOthers}
        onChange={setSignOutOthers}
        disabled={saving}
      />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {t("common:cancel")}
        </Button>
        <Button type="submit" disabled={saving}>
          {t(saving ? "common:saving" : "account:password.change")}
        </Button>
      </DialogFooter>
    </form>
  );
}
