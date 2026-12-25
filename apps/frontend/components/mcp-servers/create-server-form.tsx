"use client";

import {
  type CreateServerFormData,
  createServerFormSchema,
  type McpServer,
  type McpServerType,
  McpServerTypeEnum,
} from "@repo/zod-types";
import type { ComponentProps } from "react";
import {
  type Control,
  type FieldPath,
  useForm,
  type UseFormReturn,
} from "react-hook-form";
import { toast } from "sonner";

import { OwnershipSelect } from "@/components/access/ownership-select";
import { AdvancedOAuthSection } from "@/components/advanced-oauth-section";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import {
  parseArgs,
  parseForwardHeaders,
  parseKeyValueLines,
} from "@/lib/server-config-text";
import { trpc } from "@/lib/trpc";
import { createTranslatedZodResolver } from "@/lib/zod-resolver";

const { STDIO, SSE, STREAMABLE_HTTP } = McpServerTypeEnum.enum;

const EMPTY = {
  name: "",
  description: "",
  command: "",
  args: "",
  env: "",
  url: "",
  bearerToken: "",
  headers: "",
  forward_headers: "",
  user_id: undefined,
  oauth_client_id: "",
  oauth_client_secret: "",
  oauth_authorization_endpoint: "",
  oauth_token_endpoint: "",
  oauth_scope: "",
  oauth_token_endpoint_auth_method: "none",
} satisfies Partial<CreateServerFormData>;

/** A pre-registered OAuth client, when one was typed in. */
const oauthClient = (data: CreateServerFormData) =>
  data.type !== STDIO && data.oauth_client_id?.trim()
    ? {
        client_id: data.oauth_client_id.trim(),
        client_secret: data.oauth_client_secret || undefined,
        authorization_endpoint: data.oauth_authorization_endpoint || undefined,
        token_endpoint: data.oauth_token_endpoint || undefined,
        scope: data.oauth_scope || undefined,
        token_endpoint_auth_method:
          data.oauth_token_endpoint_auth_method || "none",
      }
    : undefined;

/** Adds an MCP server, from scratch or from what a catalogue says of it. */
export function CreateServerForm({
  defaults,
  submitLabel,
  onCreated,
  onCancel,
}: {
  defaults?: Partial<CreateServerFormData>;
  submitLabel?: string;
  onCreated: (server: McpServer) => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslations();
  const { isAdmin, can } = useAccess();
  const utils = trpc.useUtils();
  const canCreateStdio = can("mcp_servers.create_stdio");

  const form = useForm<CreateServerFormData>({
    resolver: createTranslatedZodResolver(createServerFormSchema, t),
    defaultValues: {
      ...EMPTY,
      type: canCreateStdio ? STDIO : STREAMABLE_HTTP,
      ...defaults,
    },
  });
  const type = form.watch("type");

  const failed = (message?: string) => {
    // Next to the name when that is what is refused
    if (message && /server names? must/i.test(message)) {
      form.setError("name", { message }, { shouldFocus: true });
    } else {
      toast.error(t("mcp-servers:createError"), { description: message });
    }
  };
  const create = trpc.frontend.mcpServers.create.useMutation({
    onSuccess: (result) => {
      if (!result.success || !result.data) return failed(result.message);
      utils.frontend.mcpServers.list.invalidate();
      utils.frontend.mcpUpdates.invalidate();
      utils.frontend.attention.get.invalidate();
      toast.success(t("mcp-servers:serverCreated"));
      onCreated(result.data);
    },
    onError: (error) => failed(error.message),
  });

  return (
    <Form {...form}>
      <form
        className="min-w-0 space-y-4"
        onSubmit={form.handleSubmit((data) =>
          create.mutate({
            name: data.name,
            description: data.description,
            type: data.type,
            command: data.command,
            args: parseArgs(data.args ?? ""),
            env: parseKeyValueLines(data.env ?? ""),
            url: data.url,
            bearerToken: data.bearerToken,
            headers: parseKeyValueLines(data.headers ?? ""),
            forward_headers: parseForwardHeaders(data.forward_headers ?? ""),
            user_id: data.user_id,
            oauth_client_info: oauthClient(data),
          }),
        )}
      >
        <TextField
          control={form.control}
          name="name"
          label={t("mcp-servers:name")}
          placeholder={t("mcp-servers:namePlaceholder")}
        />
        <TextField
          control={form.control}
          name="description"
          label={t("mcp-servers:descriptionLabel")}
          placeholder={t("mcp-servers:descriptionPlaceholder")}
        />
        <FormField
          control={form.control}
          name="type"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("mcp-servers:type")}</FormLabel>
              <Select
                value={field.value}
                onValueChange={(value) =>
                  field.onChange(value as McpServerType)
                }
              >
                <FormControl>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  <SelectItem
                    value={STDIO}
                    disabled={!canCreateStdio}
                    description={t(
                      canCreateStdio
                        ? "mcp-servers:typeHelp.stdio"
                        : "access:stdioRequiresPermission",
                    )}
                  >
                    {t("mcp-servers:types.STDIO")}
                  </SelectItem>
                  <SelectItem
                    value={STREAMABLE_HTTP}
                    description={t("mcp-servers:typeHelp.http")}
                  >
                    {t("mcp-servers:types.STREAMABLE_HTTP")}
                  </SelectItem>
                  <SelectItem
                    value={SSE}
                    description={t("mcp-servers:typeHelp.sse")}
                  >
                    {t("mcp-servers:types.SSE")}
                  </SelectItem>
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />

        {type === STDIO ? (
          <>
            <TextField
              control={form.control}
              name="command"
              label={t("mcp-servers:command")}
              placeholder={t("mcp-servers:commandPlaceholder")}
              className="font-mono"
            />
            <TextField
              control={form.control}
              name="args"
              label={t("mcp-servers:args")}
              placeholder={t("mcp-servers:argsPlaceholder")}
              help={t("mcp-servers:argsHelp")}
              className="font-mono"
            />
            <TextField
              control={form.control}
              name="env"
              label={t("mcp-servers:env")}
              placeholder={t("mcp-servers:envPlaceholder")}
              className="font-mono"
              lines
            />
          </>
        ) : (
          <>
            <TextField
              control={form.control}
              name="url"
              label={t("mcp-servers:url")}
              placeholder={t("mcp-servers:urlPlaceholder")}
              className="font-mono"
              type="url"
            />
            <TextField
              control={form.control}
              name="bearerToken"
              label={t("mcp-servers:bearerToken")}
              placeholder={t("mcp-servers:bearerTokenPlaceholder")}
              help={t("mcp-servers:bearerTokenHelp")}
              className="font-mono"
              autoComplete="off"
            />
            <details className="rounded-md border border-dashed bg-muted/30 open:pb-3">
              <summary className="cursor-pointer p-3 text-sm font-medium">
                {t("mcp-servers:headersSection")}
              </summary>
              <div className="space-y-4 px-3">
                <TextField
                  control={form.control}
                  name="headers"
                  label={t("mcp-servers:headers")}
                  placeholder={t("mcp-servers:headersPlaceholder")}
                  className="font-mono"
                  lines
                />
                <TextField
                  control={form.control}
                  name="forward_headers"
                  label={t("mcp-servers:forwardHeaders")}
                  placeholder={t("mcp-servers:forwardHeadersPlaceholder")}
                  help={`${t("mcp-servers:forwardHeadersHelp")} ${t("mcp-servers:forwardHeadersWarning")}`}
                  className="font-mono"
                  lines
                />
              </div>
            </details>
            <AdvancedOAuthSection
              form={
                form as unknown as Parameters<
                  typeof AdvancedOAuthSection
                >[0]["form"]
              }
              idPrefix="create"
            />
          </>
        )}

        {isAdmin && <Owner form={form} />}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {onCancel && (
            <Button
              type="button"
              variant="outline"
              onClick={onCancel}
              disabled={create.isPending}
            >
              {t("common:cancel")}
            </Button>
          )}
          <Button type="submit" disabled={create.isPending}>
            {create.isPending
              ? t("common:creating")
              : (submitLabel ?? t("mcp-servers:addServer"))}
          </Button>
        </div>
      </form>
    </Form>
  );
}

function Owner({ form }: { form: UseFormReturn<CreateServerFormData> }) {
  const { t } = useTranslations();
  return (
    <FormField
      control={form.control}
      name="user_id"
      render={({ field }) => (
        <FormItem>
          <FormLabel htmlFor="create-server-owner">
            {t("access:ownership.label")}
          </FormLabel>
          <OwnershipSelect
            id="create-server-owner"
            value={field.value}
            onChange={field.onChange}
          />
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

function TextField({
  control,
  name,
  label,
  help,
  lines,
  className,
  ...input
}: {
  control: Control<CreateServerFormData>;
  name: FieldPath<CreateServerFormData>;
  label: string;
  help?: string;
  /** One value per line */
  lines?: boolean;
} & Pick<
  ComponentProps<"input">,
  "placeholder" | "type" | "className" | "autoComplete"
>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            {lines ? (
              <Textarea
                {...field}
                value={field.value ?? ""}
                placeholder={input.placeholder}
                rows={3}
                className={className}
              />
            ) : (
              <Input
                {...field}
                {...input}
                value={field.value ?? ""}
                className={className}
              />
            )}
          </FormControl>
          {help && <FormDescription>{help}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
