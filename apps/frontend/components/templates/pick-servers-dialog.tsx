"use client";

import type { McpServer } from "@repo/zod-types";
import { type FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTranslations } from "@/hooks/useTranslations";
import { formatArgs } from "@/lib/server-config-text";

/** Chooses servers, to make a template of them or to follow one. */
export function PickServersDialog({
  open,
  servers,
  description,
  submitLabel,
  isPending,
  onSubmit,
  onClose,
}: {
  open: boolean;
  servers: McpServer[];
  description: string;
  submitLabel: string;
  isPending: boolean;
  onSubmit: (uuids: string[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslations();
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("templates:pick.title")}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {servers.length === 0 ? (
          <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
            {t("templates:pick.none")}
          </p>
        ) : (
          <PickForm
            servers={servers}
            submitLabel={submitLabel}
            isPending={isPending}
            onSubmit={onSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PickForm({
  servers,
  submitLabel,
  isPending,
  onSubmit,
}: {
  servers: McpServer[];
  submitLabel: string;
  isPending: boolean;
  onSubmit: (uuids: string[]) => void;
}) {
  const { t } = useTranslations();
  const [chosen, setChosen] = useState<string[]>([]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (chosen.length > 0) onSubmit(chosen);
  };
  return (
    <form onSubmit={submit} className="min-w-0 space-y-4">
      <ul className="max-h-[50dvh] divide-y overflow-y-auto rounded-md border">
        {servers.map((server) => (
          <li key={server.uuid}>
            <label className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-muted/50">
              <Checkbox
                className="mt-0.5"
                checked={chosen.includes(server.uuid)}
                onCheckedChange={(checked) =>
                  setChosen((current) =>
                    checked === true
                      ? [...current, server.uuid]
                      : current.filter((uuid) => uuid !== server.uuid),
                  )
                }
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{server.name}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {server.url ??
                    `${server.command ?? ""} ${formatArgs(server.args)}`}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <DialogFooter className="gap-3 sm:items-center">
        <p className="mr-auto text-sm text-muted-foreground" role="status">
          {t("templates:pick.selected", { count: chosen.length })}
        </p>
        <Button type="submit" disabled={chosen.length === 0 || isPending}>
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
