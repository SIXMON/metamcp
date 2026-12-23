"use client";

import { CircleAlert } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";

import { OwnershipSelect } from "@/components/access/ownership-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/hooks/useAccess";
import { useRefreshTemplates } from "@/hooks/useServerTemplates";
import { useTranslations } from "@/hooks/useTranslations";
import type { ServerTemplate } from "@/lib/server-templates";
import { trpc } from "@/lib/trpc";

import { ServerValuesFields } from "./server-values-fields";

/** Another server of a template: a name and its own values. */
export function AddServerDialog({
  template,
  onClose,
}: {
  template: ServerTemplate | null;
  onClose: () => void;
}) {
  const { t } = useTranslations();
  return (
    <Dialog
      open={template !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {template && (
          <>
            <DialogHeader>
              <DialogTitle className="pr-6 leading-snug">
                {t("templates:add.title", { name: template.name })}
              </DialogTitle>
              <DialogDescription>
                {template.description || t("templates:add.description")}
              </DialogDescription>
            </DialogHeader>
            <AddServerForm template={template} onClose={onClose} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddServerForm({
  template,
  onClose,
}: {
  template: ServerTemplate;
  onClose: () => void;
}) {
  const { t } = useTranslations();
  const { isAdmin } = useAccess();
  const refresh = useRefreshTemplates();
  const [name, setName] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [owner, setOwner] = useState<null | undefined>(undefined);
  const [refusal, setRefusal] = useState<string | null>(null);

  const create = trpc.frontend.mcpServers.create.useMutation({
    onSuccess: async (result) => {
      if (!result.success) {
        setRefusal(result.message ?? t("mcp-servers:createError"));
        return;
      }
      toast.success(t("mcp-servers:serverCreated"));
      onClose();
      await refresh();
    },
    onError: (error) => setRefusal(error.message),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setRefusal(null);
    create.mutate({
      name: name.trim(),
      type: template.type,
      template_uuid: template.uuid,
      template_values: values,
      user_id: owner,
    });
  };

  return (
    <form onSubmit={submit} className="min-w-0 space-y-6">
      <div className="space-y-2">
        <label htmlFor="template-server-name" className="text-sm font-medium">
          {t("mcp-servers:serverName")}
        </label>
        <p
          id="template-server-name-help"
          className="text-xs text-muted-foreground"
        >
          {t("templates:add.nameHelp")}
        </p>
        <Input
          id="template-server-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-describedby="template-server-name-help"
          pattern="[A-Za-z0-9\-]+(_[A-Za-z0-9\-]+)*"
          title={t("templates:add.nameHelp")}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
        />
      </div>
      <ServerValuesFields
        idPrefix="template-server"
        variables={template.variables}
        values={values}
        onChange={setValues}
      />
      {/* A personal template is for the servers of its owner */}
      {isAdmin && !template.owner && (
        <div className="space-y-2">
          <label
            htmlFor="template-server-owner"
            className="text-sm font-medium"
          >
            {t("access:ownership.label")}
          </label>
          <OwnershipSelect
            id="template-server-owner"
            value={owner}
            onChange={setOwner}
          />
        </div>
      )}
      {refusal && (
        <p
          role="alert"
          className="flex items-start gap-2 text-sm text-tone-danger"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {refusal}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common:cancel")}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {t("mcp-servers:addServer")}
        </Button>
      </DialogFooter>
    </form>
  );
}
