"use client";

import type { NamespaceTool } from "@repo/zod-types";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";

import { Link } from "@/components/link";
import { SettingSwitch } from "@/components/setting-switch";
import { ToolDefinition } from "@/components/tool-definition";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useTranslations } from "@/hooks/useTranslations";
import { formatHints, parseHints, readsOnly } from "@/lib/namespace-tools";
import { trpc } from "@/lib/trpc";

/** What a tool does, and how this namespace presents it. */
export function ToolSheet({
  tool,
  namespaceUuid,
  canEdit,
  canOpenServer,
  onClose,
}: {
  tool: NamespaceTool | undefined;
  namespaceUuid: string;
  canEdit: boolean;
  canOpenServer: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet open={!!tool} onOpenChange={(open) => !open && onClose()}>
      {tool && (
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader className="border-b pr-12">
            <SheetTitle className="font-mono break-all">
              {tool.overrideName || tool.name}
            </SheetTitle>
            <SheetDescription>
              {canOpenServer ? (
                <Link
                  href={`/mcp-servers/${tool.serverUuid}`}
                  className="underline underline-offset-4 hover:text-foreground"
                >
                  {tool.serverName}
                </Link>
              ) : (
                tool.serverName
              )}
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-6 px-4 pb-8">
            <ToolDefinition tool={tool} />
            {canEdit && (
              <Customization
                key={tool.uuid}
                tool={tool}
                namespaceUuid={namespaceUuid}
                onSaved={onClose}
              />
            )}
          </div>
        </SheetContent>
      )}
    </Sheet>
  );
}

function Customization({
  tool,
  namespaceUuid,
  onSaved,
}: {
  tool: NamespaceTool;
  namespaceUuid: string;
  onSaved: () => void;
}) {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  const id = useId();
  const original = {
    name: tool.name,
    title: tool.title ?? "",
    description: tool.description ?? "",
    hints: "",
  };
  const [draft, setDraft] = useState({
    name: tool.overrideName || original.name,
    title: tool.overrideTitle ?? original.title,
    description: tool.overrideDescription ?? original.description,
    hints: formatHints(tool.overrideAnnotations),
  });
  const set = (change: Partial<typeof draft>) =>
    setDraft((current) => ({ ...current, ...change }));

  const save = trpc.frontend.namespaces.updateToolOverrides.useMutation({
    onSuccess: (result) => {
      if (!result.success) {
        toast.error(t("namespaces:tools.saveFailed"), {
          description: result.message,
        });
        return;
      }
      utils.frontend.namespaces.getTools.invalidate({ namespaceUuid });
      toast.success(t("namespaces:tools.saved"));
      onSaved();
    },
    onError: (error) =>
      toast.error(t("namespaces:tools.saveFailed"), {
        description: error.message,
      }),
  });

  const hints = parseHints(draft.hints);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!hints) return;
    // What the server says is not a customization: it follows the server
    const changed = (value: string, from: string) =>
      value === from ? null : value;
    save.mutate({
      namespaceUuid,
      toolUuid: tool.uuid,
      serverUuid: tool.serverUuid,
      overrideName: draft.name.trim()
        ? changed(draft.name.trim(), original.name)
        : null,
      overrideTitle: draft.title.trim()
        ? changed(draft.title.trim(), original.title)
        : null,
      overrideDescription: changed(draft.description, original.description),
      overrideAnnotations: Object.keys(hints).length > 0 ? hints : null,
    });
  };

  const setReadOnly = (on: boolean) => {
    if (!hints) return;
    const { readOnlyHint: _previous, ...others } = hints;
    set({
      hints: formatHints(
        on === (tool.annotations?.readOnlyHint === true)
          ? others
          : { ...others, readOnlyHint: on },
      ),
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4 border-t pt-6">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">
          {t("namespaces:tools.customize")}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t("namespaces:tools.customizeHelp")}
        </p>
      </div>
      <div className="space-y-2">
        <label htmlFor={`${id}-name`} className="text-sm font-medium">
          {t("common:name")}
        </label>
        <Input
          id={`${id}-name`}
          value={draft.name}
          placeholder={original.name}
          className="font-mono"
          onChange={(event) => set({ name: event.target.value })}
        />
      </div>
      <div className="space-y-2">
        <label htmlFor={`${id}-title`} className="text-sm font-medium">
          {t("namespaces:tools.title")}
        </label>
        <Input
          id={`${id}-title`}
          value={draft.title}
          onChange={(event) => set({ title: event.target.value })}
        />
      </div>
      <div className="space-y-2">
        <label htmlFor={`${id}-description`} className="text-sm font-medium">
          {t("common:description")}
        </label>
        <Textarea
          id={`${id}-description`}
          value={draft.description}
          rows={5}
          onChange={(event) => set({ description: event.target.value })}
        />
      </div>
      <SettingSwitch
        label={t("namespaces:tools.readsOnly")}
        help={t("namespaces:tools.readsOnlyHelp")}
        checked={
          !!hints &&
          readsOnly({
            annotations: tool.annotations,
            overrideAnnotations: hints,
          })
        }
        onChange={setReadOnly}
        disabled={!hints}
      />
      <details className="space-y-2 text-sm" open={!hints || undefined}>
        <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
          {t("namespaces:tools.hints")}
        </summary>
        <p id={`${id}-hints-help`} className="mt-2 text-muted-foreground">
          {t("namespaces:tools.hintsHelp")}
        </p>
        <Textarea
          aria-label={t("namespaces:tools.hints")}
          aria-describedby={`${id}-hints-help`}
          aria-invalid={!hints}
          value={draft.hints}
          rows={5}
          className="font-mono text-xs"
          placeholder={'{ "destructiveHint": true }'}
          onChange={(event) => set({ hints: event.target.value })}
        />
        {!hints && (
          <p role="alert" className="text-destructive">
            {t("namespaces:tools.hintsInvalid")}
          </p>
        )}
      </details>
      <div className="flex flex-wrap justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={() => setDraft(original)}
        >
          {t("namespaces:tools.reset")}
        </Button>
        <Button type="submit" disabled={save.isPending || !hints}>
          {t(save.isPending ? "common:saving" : "common:saveChanges")}
        </Button>
      </div>
    </form>
  );
}
