"use client";

import type { ApiKeyScope } from "@repo/zod-types";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";

import { OwnershipSelect } from "@/components/access/ownership-select";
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
import { Label } from "@/components/ui/label";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { type ApiKeyRow, trpc } from "@/lib/trpc";

import { ApiKeyScopeFields } from "./api-key-scope-fields";
import { ExpiryField } from "./expiry-field";
import { NewKey } from "./new-key";

const NAME_PATTERN = /^[a-zA-Z0-9_\s-]+$/;
const NAME_MAX = 100;

/** Creates an API key and shows it once, or changes the given one. */
export function ApiKeyDialog({
  apiKey,
  open,
  onOpenChange,
}: {
  apiKey?: ApiKeyRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslations();
  const [created, setCreated] = useState<string>();
  const close = () => {
    setCreated(undefined);
    onOpenChange(false);
  };
  return (
    <Dialog
      open={open}
      // The key is lost once closed: only its own button does it
      onOpenChange={(next) => !next && !created && close()}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"
        showCloseButton={!created}
      >
        <DialogHeader>
          <DialogTitle>
            {t(
              created
                ? "api-keys:keyOnceTitle"
                : apiKey
                  ? "api-keys:editApiKey"
                  : "api-keys:createApiKey",
            )}
          </DialogTitle>
          <DialogDescription>
            {t(
              created
                ? "api-keys:keyOnceWarning"
                : apiKey
                  ? "api-keys:editApiKeyDescription"
                  : "api-keys:createApiKeyDescription",
            )}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          <NewKey value={created} onDone={close} />
        ) : (
          <ApiKeyForm apiKey={apiKey} onCreated={setCreated} onClose={close} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ApiKeyForm({
  apiKey,
  onCreated,
  onClose,
}: {
  apiKey?: ApiKeyRow;
  onCreated: (key: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslations();
  const { isAdmin } = useAccess();
  const utils = trpc.useUtils();
  const id = useId();
  const current = {
    scope: apiKey?.scope ?? ("user" as ApiKeyScope),
    endpointUuids: apiKey?.endpoints.map((endpoint) => endpoint.uuid) ?? [],
    expiresAt: apiKey?.expires_at
      ? new Date(apiKey.expires_at).toISOString()
      : null,
  };
  const [name, setName] = useState(apiKey?.name ?? "");
  const [active, setActive] = useState(apiKey?.is_active ?? true);
  const [owner, setOwner] = useState<string | null | undefined>(
    apiKey?.user_id,
  );
  const [scope, setScope] = useState(current.scope);
  const [endpointUuids, setEndpointUuids] = useState(current.endpointUuids);
  const [expiresAt, setExpiresAt] = useState(current.expiresAt);
  const [submitted, setSubmitted] = useState(false);

  const saved = () => {
    utils.frontend.apiKeys.list.invalidate();
    utils.frontend.attention.get.invalidate();
  };
  const create = trpc.frontend.apiKeys.create.useMutation({
    onSuccess: (result) => {
      saved();
      onCreated(result.key);
    },
    onError: (error) =>
      toast.error(t("api-keys:createError"), { description: error.message }),
  });
  const update = trpc.frontend.apiKeys.update.useMutation({
    onSuccess: () => {
      saved();
      toast.success(t("api-keys:apiKeyUpdated"));
      onClose();
    },
    onError: (error) =>
      toast.error(t("api-keys:updateError"), { description: error.message }),
  });
  const saving = create.isPending || update.isPending;

  const nameError = !name.trim()
    ? t("validation:apiKeyName.required")
    : !NAME_PATTERN.test(name)
      ? t("api-keys:nameInvalid")
      : undefined;
  const endpointsError =
    scope === "endpoints" && endpointUuids.length === 0
      ? t("validation:apiKeyScope.endpointsRequired")
      : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (nameError || endpointsError) return;
    const endpoint_uuids = scope === "endpoints" ? endpointUuids : [];
    if (!apiKey) {
      create.mutate({
        name: name.trim(),
        user_id: owner,
        scope,
        endpoint_uuids,
        expires_at: expiresAt,
      });
      return;
    }
    const sorted = (uuids: string[]) => [...uuids].sort().join();
    const scopeChanged =
      scope !== current.scope ||
      sorted(endpoint_uuids) !==
        sorted(scope === "endpoints" ? current.endpointUuids : []);
    update.mutate({
      uuid: apiKey.uuid,
      name: name.trim(),
      is_active: active,
      ...(scopeChanged && {
        scope,
        ...(scope === "endpoints" && { endpoint_uuids }),
      }),
      ...(expiresAt !== current.expiresAt && { expires_at: expiresAt }),
    });
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>{t("common:name")}</Label>
        <Input
          id={`${id}-name`}
          value={name}
          maxLength={NAME_MAX}
          placeholder={t("api-keys:namePlaceholder")}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={submitted && !!nameError}
          aria-describedby={
            submitted && nameError ? `${id}-name-error` : undefined
          }
        />
        {submitted && nameError && (
          <p
            id={`${id}-name-error`}
            role="alert"
            className="text-sm text-destructive"
          >
            {nameError}
          </p>
        )}
      </div>

      {apiKey && (
        <SettingSwitch
          label={t("common:active")}
          help={t("api-keys:activeDescription")}
          checked={active}
          onChange={setActive}
        />
      )}
      {isAdmin && !apiKey && (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-owner`}>{t("access:ownership.label")}</Label>
          <OwnershipSelect
            id={`${id}-owner`}
            value={owner}
            onChange={setOwner}
          />
          {owner === null && (
            <p className="text-xs text-muted-foreground">
              {t("access:organizationKeyHelp")}
            </p>
          )}
        </div>
      )}

      <ExpiryField value={expiresAt} onChange={setExpiresAt} />

      <ApiKeyScopeFields
        scope={scope}
        endpointUuids={endpointUuids}
        onScopeChange={setScope}
        onEndpointUuidsChange={setEndpointUuids}
        organization={owner === null}
        error={submitted ? endpointsError : undefined}
      />

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={saving}
        >
          {t("common:cancel")}
        </Button>
        <Button type="submit" disabled={saving}>
          {t(
            saving
              ? "common:saving"
              : apiKey
                ? "common:saveChanges"
                : "api-keys:createApiKey",
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}
