"use client";

import {
  type EditEndpointFormData,
  editEndpointFormSchema,
  type Endpoint,
  type EndpointWithNamespace,
} from "@repo/zod-types";
import { type ReactNode, useId, useState } from "react";
import { type FieldPath, useForm, type UseFormReturn } from "react-hook-form";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { hasAccessLevel, useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { endpointUrls } from "@/lib/client-config";
import { getAppUrl } from "@/lib/env";
import { optionalNumber } from "@/lib/form-numbers";
import { trpc } from "@/lib/trpc";
import { createTranslatedZodResolver } from "@/lib/zod-resolver";

/** Creates an endpoint, or changes the given one. */
export function EndpointDialog({
  endpoint,
  open,
  onOpenChange,
  onSaved,
}: {
  endpoint?: EndpointWithNamespace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (endpoint: Endpoint) => void;
}) {
  const { t } = useTranslations();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t(endpoint ? "endpoints:edit.title" : "endpoints:createEndpoint")}
          </DialogTitle>
          <DialogDescription>
            {t(
              endpoint
                ? "endpoints:edit.description"
                : "endpoints:createEndpointDescription",
            )}
          </DialogDescription>
        </DialogHeader>
        <EndpointForm
          endpoint={endpoint}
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

function EndpointForm({
  endpoint,
  onCancel,
  onSaved,
}: {
  endpoint?: EndpointWithNamespace;
  onCancel: () => void;
  onSaved: (endpoint: Endpoint) => void;
}) {
  const { t } = useTranslations();
  const { isAdmin } = useAccess();
  const utils = trpc.useUtils();
  const id = useId();
  const [createMcpServer, setCreateMcpServer] = useState(true);

  // Publishing a namespace takes managing it; the current one is kept
  const { data } = trpc.frontend.namespaces.list.useQuery();
  const namespaces = (data?.data ?? []).filter(
    (namespace) =>
      hasAccessLevel(namespace.access, "manage") ||
      namespace.uuid === endpoint?.namespace_uuid,
  );

  const form = useForm<EditEndpointFormData>({
    resolver: createTranslatedZodResolver(editEndpointFormSchema, t),
    defaultValues: {
      name: endpoint?.name ?? "",
      description: endpoint?.description ?? "",
      namespaceUuid: endpoint?.namespace_uuid ?? "",
      enableApiKeyAuth: endpoint?.enable_api_key_auth ?? true,
      useQueryParamAuth: endpoint?.use_query_param_auth ?? false,
      enableOauth: endpoint?.enable_oauth ?? false,
      enableToolSearch: endpoint?.enable_tool_search ?? false,
      enableMetamcpAdminTools: endpoint?.enable_metamcp_admin_tools ?? false,
      enableMaxRate: endpoint?.enableMaxRate ?? false,
      maxRate: endpoint?.maxRate,
      maxRateSeconds: endpoint?.maxRateSeconds,
      enableClientMaxRate: endpoint?.enableClientMaxRate ?? false,
      clientMaxRate: endpoint?.clientMaxRate,
      clientMaxRateSeconds: endpoint?.clientMaxRateSeconds,
      clientMaxRateStrategy: endpoint?.clientMaxRateStrategy ?? "ip",
      clientMaxRateStrategyKey: endpoint?.clientMaxRateStrategyKey ?? "",
    },
  });
  const { errors } = form.formState;
  const values = form.watch();
  const set = form.setValue;

  const failed = (message?: string) =>
    toast.error(
      t(
        endpoint
          ? "endpoints:edit.updateFailed"
          : "endpoints:createEndpointError",
      ),
      { description: message || t("common:unexpectedError") },
    );
  const options = {
    onSuccess: (result: {
      success: boolean;
      data?: Endpoint;
      message?: string;
    }) => {
      if (!result.success || !result.data) return failed(result.message);
      utils.frontend.endpoints.invalidate();
      // An endpoint can come with a server, and keys name their endpoints
      utils.frontend.mcpServers.list.invalidate();
      utils.frontend.apiKeys.list.invalidate();
      utils.frontend.attention.get.invalidate();
      toast.success(
        t(
          endpoint
            ? "endpoints:edit.updateSuccess"
            : "endpoints:endpointCreated",
        ),
      );
      onSaved(result.data);
    },
    onError: (error: { message: string }) => failed(error.message),
  };
  const create = trpc.frontend.endpoints.create.useMutation(options);
  const update = trpc.frontend.endpoints.update.useMutation(options);
  const saving = create.isPending || update.isPending;

  const open = !values.enableApiKeyAuth && !values.enableOauth;
  // Only administrators may publish an endpoint anyone can use
  const lastMethod = (enabled?: boolean, other?: boolean) =>
    !isAdmin && !!enabled && !other;

  return (
    <form
      className="space-y-6"
      onSubmit={form.handleSubmit((submitted) =>
        endpoint
          ? update.mutate({ uuid: endpoint.uuid, ...submitted })
          : create.mutate({ ...submitted, createMcpServer }),
      )}
    >
      <div className="space-y-5">
        <Field
          form={form}
          name="name"
          label={t("endpoints:name")}
          placeholder={t("endpoints:namePlaceholder")}
          help={t("endpoints:address", {
            url: endpointUrls(getAppUrl(), values.name || "…").http,
          })}
          disabled={saving}
        />
        <div className="space-y-2">
          <label htmlFor={`${id}-description`} className="text-sm font-medium">
            {t("common:description")}
          </label>
          <Textarea
            id={`${id}-description`}
            rows={2}
            placeholder={t("endpoints:descriptionPlaceholder")}
            disabled={saving}
            {...form.register("description")}
          />
        </div>
        <div className="space-y-2">
          <label htmlFor={`${id}-namespace`} className="text-sm font-medium">
            {t("endpoints:namespace")}
          </label>
          <Select
            value={values.namespaceUuid}
            onValueChange={(uuid) => {
              set("namespaceUuid", uuid);
              form.clearErrors("namespaceUuid");
            }}
            disabled={saving}
          >
            <SelectTrigger
              id={`${id}-namespace`}
              className="w-full"
              aria-invalid={!!errors.namespaceUuid}
            >
              <SelectValue placeholder={t("endpoints:selectNamespace")} />
            </SelectTrigger>
            <SelectContent>
              {namespaces.map((namespace) => (
                <SelectItem key={namespace.uuid} value={namespace.uuid}>
                  {namespace.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p
            className={
              errors.namespaceUuid
                ? "text-sm text-destructive"
                : "text-xs text-muted-foreground"
            }
          >
            {errors.namespaceUuid?.message ??
              t(
                data && namespaces.length === 0
                  ? "endpoints:noNamespacesAvailable"
                  : "endpoints:namespaceDescription",
              )}
          </p>
        </div>
        {isAdmin && !endpoint && (
          <div className="space-y-2">
            <label htmlFor={`${id}-owner`} className="text-sm font-medium">
              {t("access:ownership.label")}
            </label>
            <OwnershipSelect
              id={`${id}-owner`}
              value={values.user_id}
              onChange={(owner) => set("user_id", owner)}
            />
          </div>
        )}
      </div>

      <Section title={t("endpoints:sections.access")}>
        <SettingSwitch
          label={t("endpoints:enableApiKeyAuth")}
          help={t("endpoints:apiKeyAuthDescription")}
          checked={!!values.enableApiKeyAuth}
          onChange={(on) => set("enableApiKeyAuth", on)}
          disabled={
            saving || lastMethod(values.enableApiKeyAuth, values.enableOauth)
          }
        />
        {values.enableApiKeyAuth && (
          <SettingSwitch
            label={t("endpoints:useQueryParamAuth")}
            help={t("endpoints:queryParamAuthDescription")}
            checked={!!values.useQueryParamAuth}
            onChange={(on) => set("useQueryParamAuth", on)}
            disabled={saving}
          />
        )}
        <SettingSwitch
          label={t("endpoints:enableOauth")}
          help={t("endpoints:oauthAuthDescription")}
          checked={!!values.enableOauth}
          onChange={(on) => set("enableOauth", on)}
          disabled={
            saving || lastMethod(values.enableOauth, values.enableApiKeyAuth)
          }
        />
        {!isAdmin && (
          <p className="text-xs text-muted-foreground">
            {t("access:endpointAuthRequired")}
          </p>
        )}
        {open && (
          <p
            role="status"
            className="rounded-md border border-tone-danger/25 bg-tone-danger/10 p-3 text-sm text-tone-danger"
          >
            {t("endpoints:openToAll")}
          </p>
        )}
      </Section>

      <Section title={t("endpoints:sections.tools")}>
        <SettingSwitch
          label={t("endpoints:toolSearch")}
          help={t("endpoints:toolSearchDescription")}
          checked={!!values.enableToolSearch}
          onChange={(on) => set("enableToolSearch", on)}
          disabled={saving}
        />
        {(isAdmin || endpoint?.enable_metamcp_admin_tools) && (
          <SettingSwitch
            label={t("endpoints:enableMetamcpAdminTools")}
            help={t("endpoints:enableMetamcpAdminToolsDescription")}
            checked={!!values.enableMetamcpAdminTools}
            onChange={(on) => set("enableMetamcpAdminTools", on)}
            disabled={
              saving || open || (!isAdmin && !values.enableMetamcpAdminTools)
            }
          />
        )}
      </Section>

      <Section title={t("endpoints:sections.limits")}>
        <SettingSwitch
          label={t("endpoints:enableMaxRate")}
          help={t("endpoints:enableMaxRateDescription")}
          checked={values.enableMaxRate}
          onChange={(on) => set("enableMaxRate", on)}
          disabled={saving}
        />
        {values.enableMaxRate && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              form={form}
              name="maxRate"
              number
              label={t("endpoints:calls")}
              disabled={saving}
            />
            <Field
              form={form}
              name="maxRateSeconds"
              number
              label={t("endpoints:perSeconds")}
              disabled={saving}
            />
          </div>
        )}
        <SettingSwitch
          label={t("endpoints:enableClientMaxRate")}
          help={t("endpoints:enableClientMaxRateDescription")}
          checked={values.enableClientMaxRate}
          onChange={(on) => set("enableClientMaxRate", on)}
          disabled={saving}
        />
        {values.enableClientMaxRate && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              form={form}
              name="clientMaxRate"
              number
              label={t("endpoints:calls")}
              disabled={saving}
            />
            <Field
              form={form}
              name="clientMaxRateSeconds"
              number
              label={t("endpoints:perSeconds")}
              disabled={saving}
            />
            <div className="space-y-2">
              <label htmlFor={`${id}-strategy`} className="text-sm font-medium">
                {t("endpoints:clientMaxRateStrategy")}
              </label>
              <Select
                value={values.clientMaxRateStrategy || "ip"}
                onValueChange={(strategy) =>
                  set("clientMaxRateStrategy", strategy)
                }
                disabled={saving}
              >
                <SelectTrigger id={`${id}-strategy`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ip">
                    {t("endpoints:ipStrategy")}
                  </SelectItem>
                  <SelectItem value="header">
                    {t("endpoints:headerStrategy")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            {values.clientMaxRateStrategy === "header" && (
              <Field
                form={form}
                name="clientMaxRateStrategyKey"
                label={t("endpoints:clientMaxRateStrategyKey")}
                placeholder="X-Client-Id"
                disabled={saving}
              />
            )}
          </div>
        )}
      </Section>

      {!endpoint && (
        <Section title={t("endpoints:sections.inspect")}>
          <SettingSwitch
            label={t("endpoints:createMcpServerDescription")}
            help={t("endpoints:createMcpServerExplanation")}
            checked={createMcpServer}
            onChange={setCreateMcpServer}
            disabled={saving}
          />
        </Section>
      )}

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
              : endpoint
                ? "common:saveChanges"
                : "endpoints:createEndpoint",
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-4 border-t pt-5">
      <legend className="float-left mb-4 w-full text-sm font-semibold">
        {title}
      </legend>
      <div className="clear-both space-y-4">{children}</div>
    </fieldset>
  );
}

function Field({
  form,
  name,
  label,
  help,
  number,
  placeholder,
  disabled,
}: {
  form: UseFormReturn<EditEndpointFormData>;
  name: FieldPath<EditEndpointFormData>;
  label: string;
  help?: string;
  number?: boolean;
  placeholder?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const error = form.formState.errors[name];
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        type={number ? "number" : "text"}
        min={number ? 1 : undefined}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={!!error}
        aria-describedby={error || help ? `${id}-help` : undefined}
        {...form.register(
          name,
          number ? { setValueAs: optionalNumber } : undefined,
        )}
      />
      {(error || help) && (
        <p
          id={`${id}-help`}
          className={
            error
              ? "text-sm text-destructive"
              : "text-xs break-all text-muted-foreground"
          }
        >
          {error?.message ?? help}
        </p>
      )}
    </div>
  );
}
