"use client";

import {
  type AlertSettings,
  type AttentionKind,
  AttentionKindEnum,
  type TestAlertResponse,
  type UpdateAlertSettingsRequest,
} from "@repo/zod-types";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import { SettingSwitch } from "@/components/setting-switch";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

import { AccountSection } from "./account-section";

/** Which problems someone is told about, and how. */
export function AlertsSection({ email }: { email: string }) {
  const { t } = useTranslations();
  const { data } = trpc.frontend.attention.getAlertSettings.useQuery();
  return (
    <AccountSection
      title={t("account:alerts.title")}
      description={t("account:alerts.description")}
    >
      {data ? (
        <AlertsForm settings={data} email={email} />
      ) : (
        <Skeleton className="h-64" />
      )}
    </AccountSection>
  );
}

function AlertsForm({
  settings,
  email,
}: {
  settings: AlertSettings;
  email: string;
}) {
  const { t, locale } = useTranslations();
  const utils = trpc.useUtils();
  const cache = utils.frontend.attention.getAlertSettings;
  const test = trpc.frontend.attention.testAlert.useMutation({
    onError: (error) =>
      toast.error(t("account:alerts.testFailed"), {
        description: error.message,
      }),
  });
  const update = trpc.frontend.attention.updateAlertSettings.useMutation({
    // A switch must not wait for the server
    onMutate: ({ mail, kinds }) => {
      test.reset();
      cache.setData(undefined, (old) => old && { ...old, mail, kinds });
    },
    onSuccess: (saved) => cache.setData(undefined, saved),
    onError: (error) => {
      toast.error(t("account:alerts.saveError"), {
        description: error.message,
      });
      void cache.invalidate();
    },
  });

  const { mail, kinds } = settings;
  const save = (change: Partial<UpdateAlertSettingsRequest>) =>
    // Alerts are written in the language the page is read in
    update.mutateAsync({ mail, kinds, language: locale, ...change });
  const toggle = (kind: AttentionKind, on: boolean) =>
    void save({
      kinds: on ? [...kinds, kind] : kinds.filter((other) => other !== kind),
    });
  const reachable =
    (mail && settings.mailAvailable) || !!settings.webhookPreview;

  return (
    <div className="space-y-8">
      <fieldset className="space-y-3">
        <legend className="mb-3 text-sm font-medium">
          {t("account:alerts.kinds")}
        </legend>
        {AttentionKindEnum.options.map((kind) => (
          <div key={kind} className="flex items-start gap-3">
            <Checkbox
              id={`alert-${kind}`}
              checked={kinds.includes(kind)}
              onCheckedChange={(on) => toggle(kind, on === true)}
              className="mt-0.5"
            />
            <Label
              htmlFor={`alert-${kind}`}
              className="cursor-pointer leading-snug font-normal"
            >
              {t(`account:alerts.kind.${kind}`)}
            </Label>
          </div>
        ))}
      </fieldset>

      <SettingSwitch
        label={t("account:alerts.mail")}
        help={
          settings.mailAvailable
            ? t("account:alerts.mailHelp", { email })
            : t("account:alerts.mailUnavailable")
        }
        checked={mail && settings.mailAvailable}
        disabled={!settings.mailAvailable}
        onChange={(on) => void save({ mail: on })}
      />

      {settings.webhookAvailable && (
        <Webhook
          preview={settings.webhookPreview}
          onSave={(webhookUrl) => save({ webhookUrl })}
        />
      )}

      <div className="space-y-3 border-t pt-6">
        <Button
          variant="outline"
          disabled={!reachable || test.isPending}
          onClick={() => test.mutate()}
        >
          {t(test.isPending ? "account:alerts.testing" : "account:alerts.test")}
        </Button>
        {!reachable && (
          <p className="text-sm text-muted-foreground">
            {t("account:alerts.nowhere")}
          </p>
        )}
        {test.data && <TestResult result={test.data} />}
      </div>
    </div>
  );
}

function Webhook({
  preview,
  onSave,
}: {
  preview: string | null;
  onSave: (url: string | null) => Promise<unknown>;
}) {
  const { t } = useTranslations();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (value: string | null) => {
    setBusy(true);
    try {
      await onSave(value);
      setUrl("");
    } catch {
      // Told by the mutation
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save(url.trim());
  };

  return (
    <div className="space-y-2">
      <Label htmlFor="alert-webhook">{t("account:alerts.webhook")}</Label>
      {preview ? (
        <div className="flex flex-wrap items-center gap-3">
          <code className="min-w-0 flex-1 rounded-md border bg-muted/50 px-3 py-2 font-mono text-sm break-all">
            {preview}
          </code>
          <Button
            id="alert-webhook"
            variant="outline"
            disabled={busy}
            onClick={() => void save(null)}
          >
            {t("account:alerts.webhookRemove")}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-wrap gap-2">
          <Input
            id="alert-webhook"
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://hooks.slack.com/services/…"
            aria-describedby="alert-webhook-help"
            autoComplete="off"
            className="min-w-0 flex-1 basis-64 font-mono"
            disabled={busy}
            required
          />
          <Button type="submit" variant="outline" disabled={busy}>
            {t("common:save")}
          </Button>
        </form>
      )}
      <p id="alert-webhook-help" className="text-xs text-muted-foreground">
        {t("account:alerts.webhookHelp")}
      </p>
    </div>
  );
}

function TestResult({ result }: { result: TestAlertResponse }) {
  const { t } = useTranslations();
  return (
    <ul role="status" className="space-y-1 text-sm">
      {(["mail", "webhook"] as const).map((channel) => {
        const outcome = result[channel];
        if (!outcome) return null;
        return (
          <li
            key={channel}
            className={
              outcome.sent ? "text-tone-sso" : "break-words text-tone-danger"
            }
          >
            {outcome.sent
              ? t(`account:alerts.sent.${channel}`)
              : t(`account:alerts.notSent.${channel}`, {
                  error: outcome.error ?? "",
                })}
          </li>
        );
      })}
    </ul>
  );
}
