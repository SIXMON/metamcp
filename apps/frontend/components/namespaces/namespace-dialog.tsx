"use client";

import {
  type EditNamespaceFormData,
  editNamespaceFormSchema,
  type Namespace,
  type NamespaceWithServers,
} from "@repo/zod-types";
import { useId } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import {
  OwnershipSelect,
  OwnerTransferSelect,
} from "@/components/access/ownership-select";
import { ServerPicker } from "@/components/namespaces/server-picker";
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
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";
import { createTranslatedZodResolver } from "@/lib/zod-resolver";

/** Creates a namespace, or changes the given one. */
export function NamespaceDialog({
  namespace,
  open,
  onOpenChange,
  onSaved,
}: {
  namespace?: NamespaceWithServers;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (namespace: Namespace) => void;
}) {
  const { t } = useTranslations();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t(
              namespace
                ? "namespaces:editNamespace"
                : "namespaces:createNamespace",
            )}
          </DialogTitle>
          <DialogDescription>
            {t(
              namespace
                ? "namespaces:edit.description"
                : "namespaces:createNamespaceDescription",
            )}
          </DialogDescription>
        </DialogHeader>
        <NamespaceForm
          namespace={namespace}
          onCancel={() => onOpenChange(false)}
          onSaved={(saved) => {
            onOpenChange(false);
            onSaved?.(saved);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function NamespaceForm({
  namespace,
  onCancel,
  onSaved,
}: {
  namespace?: NamespaceWithServers;
  onCancel: () => void;
  onSaved: (namespace: Namespace) => void;
}) {
  const { t } = useTranslations();
  const { me, isAdmin } = useAccess();
  const utils = trpc.useUtils();
  const id = useId();

  const form = useForm<EditNamespaceFormData>({
    resolver: createTranslatedZodResolver(editNamespaceFormSchema, t),
    defaultValues: {
      name: namespace?.name ?? "",
      description: namespace?.description ?? "",
      mcpServerUuids: namespace?.servers.map((server) => server.uuid) ?? [],
      // For oneself, unless an administrator chooses otherwise
      user_id: namespace?.user_id,
      new_tools: namespace?.new_tools ?? "allow",
      read_only: namespace?.read_only ?? false,
    },
  });
  const { errors } = form.formState;
  const values = form.watch();

  const failed = (message?: string) =>
    toast.error(
      t(
        namespace
          ? "namespaces:edit.updateFailed"
          : "namespaces:createNamespaceError",
      ),
      { description: message || t("common:unexpectedError") },
    );
  const options = {
    onSuccess: (result: {
      success: boolean;
      data?: Namespace;
      message?: string;
    }) => {
      if (!result.success || !result.data) return failed(result.message);
      utils.frontend.namespaces.invalidate();
      utils.frontend.attention.get.invalidate();
      toast.success(
        namespace
          ? t("namespaces:edit.updateSuccess")
          : t("namespaces:namespaceCreatedDescription", {
              name: result.data.name,
            }),
      );
      onSaved(result.data);
    },
    onError: (error: { message: string }) => failed(error.message),
  };
  const create = trpc.frontend.namespaces.create.useMutation(options);
  const update = trpc.frontend.namespaces.update.useMutation(options);
  const saving = create.isPending || update.isPending;

  return (
    <form
      className="space-y-5"
      onSubmit={form.handleSubmit((data) =>
        namespace
          ? update.mutate({ uuid: namespace.uuid, ...data })
          : create.mutate(data),
      )}
    >
      <div className="space-y-2">
        <label htmlFor={`${id}-name`} className="text-sm font-medium">
          {t("namespaces:name")}
        </label>
        <Input
          id={`${id}-name`}
          placeholder={t("namespaces:namePlaceholder")}
          disabled={saving}
          aria-invalid={!!errors.name}
          aria-describedby={errors.name ? `${id}-name-error` : undefined}
          {...form.register("name")}
        />
        {errors.name && (
          <p id={`${id}-name-error`} className="text-sm text-destructive">
            {errors.name.message}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <label htmlFor={`${id}-description`} className="text-sm font-medium">
          {t("common:description")}
        </label>
        <Textarea
          id={`${id}-description`}
          placeholder={t("namespaces:descriptionPlaceholder")}
          rows={2}
          disabled={saving}
          {...form.register("description")}
        />
      </div>

      {isAdmin && me && (
        <div className="space-y-2">
          <label htmlFor={`${id}-owner`} className="text-sm font-medium">
            {t("access:ownership.label")}
          </label>
          {namespace ? (
            <OwnerTransferSelect
              id={`${id}-owner`}
              value={values.user_id}
              onChange={(owner) => form.setValue("user_id", owner)}
              currentOwner={namespace.owner}
              currentUserId={me.userId}
            />
          ) : (
            <OwnershipSelect
              id={`${id}-owner`}
              value={values.user_id}
              onChange={(owner) => form.setValue("user_id", owner)}
            />
          )}
        </div>
      )}

      <div className="space-y-2">
        <p id={`${id}-servers`} className="text-sm font-medium">
          {t("namespaces:edit.mcpServersLabel", {
            count: values.mcpServerUuids?.length ?? 0,
          })}
        </p>
        <ServerPicker
          labelledBy={`${id}-servers`}
          value={values.mcpServerUuids ?? []}
          onChange={(uuids) => form.setValue("mcpServerUuids", uuids)}
          disabled={saving}
        />
      </div>

      <fieldset className="space-y-4 border-t pt-5">
        <legend className="sr-only">{t("namespaces:policy.title")}</legend>
        <SettingSwitch
          label={t("namespaces:policy.review")}
          help={t("namespaces:policy.reviewHelp")}
          checked={values.new_tools === "review"}
          onChange={(on) => form.setValue("new_tools", on ? "review" : "allow")}
          disabled={saving}
        />
        <SettingSwitch
          label={t("namespaces:policy.readOnly")}
          help={t("namespaces:policy.readOnlyHelp")}
          checked={values.read_only ?? false}
          onChange={(on) => form.setValue("read_only", on)}
          disabled={saving}
        />
      </fieldset>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={saving}
        >
          {t("common:cancel")}
        </Button>
        <Button type="submit" disabled={saving}>
          {t(
            saving
              ? "common:saving"
              : namespace
                ? "common:saveChanges"
                : "namespaces:createNamespace",
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}
