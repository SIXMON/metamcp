"use client";

import type { UpdateSettings } from "@repo/zod-types";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

const INTERVALS = [0, 6, 12, 24, 168];

/** How MetaMCP follows the versions of MCP servers, for the instance. */
export function UpdateSettingsCard() {
  const { t } = useTranslations();
  const { data, error } = trpc.frontend.mcpUpdates.getSettings.useQuery();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("updates:settings.title")}</CardTitle>
        <CardDescription>{t("updates:settings.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p role="alert" className="text-sm text-tone-danger">
            {error.message}
          </p>
        ) : data ? (
          // Another administrator's changes replace what is on screen
          <SettingsForm key={JSON.stringify(data)} saved={data} />
        ) : (
          <Skeleton className="h-64 w-full rounded-lg" />
        )}
      </CardContent>
    </Card>
  );
}

function SettingsForm({ saved }: { saved: UpdateSettings }) {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  const [settings, setSettings] = useState(saved);
  const change = (changes: Partial<UpdateSettings>) =>
    setSettings((current) => ({ ...current, ...changes }));

  const failed = (description?: string) =>
    toast.error(t("updates:settings.saveFailed"), { description });
  const save = trpc.frontend.mcpUpdates.setSettings.useMutation({
    onSuccess: async (result) => {
      if (!result.success) {
        failed(result.message);
        return;
      }
      toast.success(t("updates:settings.saved"));
      await utils.frontend.mcpUpdates.getSettings.invalidate();
    },
    onError: (error) => failed(error.message),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(settings);
  };
  // The environment may set an interval that is not in the list
  const intervals = INTERVALS.includes(settings.checkIntervalHours)
    ? INTERVALS
    : [...INTERVALS, settings.checkIntervalHours].sort((a, b) => a - b);

  return (
    <form onSubmit={submit} className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor="update-interval" className="text-base">
          {t("updates:settings.interval")}
        </Label>
        <p id="update-interval-help" className="text-sm text-muted-foreground">
          {t("updates:settings.intervalHelp")}
        </p>
        <Select
          value={String(settings.checkIntervalHours)}
          onValueChange={(value) =>
            change({ checkIntervalHours: Number(value) })
          }
        >
          <SelectTrigger
            id="update-interval"
            aria-describedby="update-interval-help"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {intervals.map((hours) => (
              <SelectItem key={hours} value={String(hours)}>
                {INTERVALS.includes(hours)
                  ? t(`updates:settings.intervals.${hours}`)
                  : t("updates:settings.hours", { count: hours })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label htmlFor="update-age" className="text-base">
          {t("updates:settings.minAge")}
        </Label>
        <p id="update-age-help" className="text-sm text-muted-foreground">
          {t("updates:settings.minAgeHelp")}
        </p>
        <Input
          id="update-age"
          type="number"
          required
          min={0}
          max={365}
          step={1}
          className="w-28"
          aria-describedby="update-age-help"
          value={
            Number.isNaN(settings.minReleaseAgeDays)
              ? ""
              : settings.minReleaseAgeDays
          }
          onChange={(event) =>
            change({ minReleaseAgeDays: event.target.valueAsNumber })
          }
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="update-hold" className="text-base">
          {t("updates:settings.holdOn")}
        </Label>
        <p id="update-hold-help" className="text-sm text-muted-foreground">
          {t("updates:settings.holdOnHelp")}
        </p>
        <Select
          value={settings.holdOn}
          onValueChange={(holdOn: UpdateSettings["holdOn"]) =>
            change({ holdOn })
          }
        >
          <SelectTrigger id="update-hold" aria-describedby="update-hold-help">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="breaking">
              {t("updates:settings.breaking")}
            </SelectItem>
            <SelectItem value="any">{t("updates:settings.any")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label htmlFor="update-vulnerabilities" className="text-base">
            {t("updates:settings.vulnerabilities")}
          </Label>
          <p
            id="update-vulnerabilities-help"
            className="text-sm text-muted-foreground"
          >
            {t("updates:settings.vulnerabilitiesHelp")}
          </p>
        </div>
        <Switch
          id="update-vulnerabilities"
          aria-describedby="update-vulnerabilities-help"
          checked={settings.checkVulnerabilities}
          onCheckedChange={(checkVulnerabilities) =>
            change({ checkVulnerabilities })
          }
        />
      </div>

      <Button
        type="submit"
        disabled={
          save.isPending || JSON.stringify(settings) === JSON.stringify(saved)
        }
      >
        {t("updates:settings.save")}
      </Button>
    </form>
  );
}
