"use client";

import {
  EditServerFormData,
  EditServerFormSchema,
  McpServer,
  McpServerTypeEnum,
  UpdateMcpServerRequest,
} from "@repo/zod-types";
import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { OwnerTransferSelect } from "@/components/access/ownership-select";
import { AdvancedOAuthSection } from "@/components/advanced-oauth-section";
import { ServerValuesFields } from "@/components/templates/server-values-fields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import {
  formatArgs,
  formatForwardHeaders,
  formatKeyValueLines,
  parseArgs,
  parseForwardHeaders,
  parseKeyValueLines,
} from "@/lib/server-config-text";
import { trpc } from "@/lib/trpc";
import { createTranslatedZodResolver } from "@/lib/zod-resolver";

interface EditMcpServerProps {
  server: McpServer | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (updatedServer: McpServer) => void;
}

export function EditMcpServer({
  server,
  isOpen,
  onClose,
  onSuccess,
}: EditMcpServerProps) {
  const [isUpdating, setIsUpdating] = useState(false);
  // A server that follows a template only has its values to change
  const template = server?.template;
  const [values, setValues] = useState<Record<string, string>>({});
  const { t } = useTranslations();
  const { me, isAdmin, can } = useAccess();
  const canEditStdio = can("mcp_servers.create_stdio");
  // Changing what a STDIO server executes requires the STDIO permission.
  const stdioLocked =
    !canEditStdio && server?.type === McpServerTypeEnum.enum.STDIO;

  // Get tRPC utils for cache invalidation
  const utils = trpc.useUtils();

  // tRPC mutation for updating MCP server
  const updateServerMutation = trpc.frontend.mcpServers.update.useMutation({
    onSuccess: (data) => {
      if (data.success && data.data) {
        // Invalidate both the list and individual server queries
        utils.frontend.mcpServers.list.invalidate();
        utils.frontend.mcpUpdates.invalidate();
        utils.frontend.serverTemplates.invalidate();
        if (server) {
          utils.frontend.mcpServers.get.invalidate({ uuid: server.uuid });
          // The form shows the OAuth client again when it opens next
          utils.frontend.oauth.get.invalidate({ mcp_server_uuid: server.uuid });
        }
        // Namespaces show the servers they are made of
        utils.frontend.namespaces.get.invalidate();

        toast.success(t("mcp-servers:serverUpdated"), {
          description: t("mcp-servers:serverUpdateSuccess", {
            name: data.data.name,
          }),
        });
        onSuccess(data.data);
        onClose();
        editForm.reset();
      } else {
        // Handle business logic errors returned by the backend
        const errorMessage = data.message || t("mcp-servers:serverUpdateError");

        // Check if this is a unique constraint violation for server name
        if (
          errorMessage.includes("already exists") &&
          errorMessage.includes("Server names must be unique")
        ) {
          // Set form error for the name field
          editForm.setError("name", {
            type: "manual",
            message: errorMessage,
          });
          toast.error(t("mcp-servers:serverNameExists"), {
            description: t("mcp-servers:serverNameExistsDesc"),
          });
        } else if (
          errorMessage.includes("is invalid") &&
          errorMessage.includes("Server names must only contain")
        ) {
          // Handle invalid server name format
          editForm.setError("name", {
            type: "manual",
            message: errorMessage,
          });
          toast.error(t("mcp-servers:invalidServerName"), {
            description: t("mcp-servers:invalidServerNameDesc"),
          });
        } else {
          // Generic error handling
          toast.error(t("mcp-servers:serverUpdateError"), {
            description: errorMessage,
          });
        }
      }
    },
    onError: (error) => {
      console.error("Error updating server:", error);

      // Check if this is a unique constraint violation for server name
      if (
        error.message.includes("already exists") &&
        error.message.includes("Server names must be unique")
      ) {
        // Set form error for the name field
        editForm.setError("name", {
          type: "manual",
          message: error.message,
        });
        toast.error(t("mcp-servers:serverNameExists"), {
          description: t("mcp-servers:serverNameExistsDesc"),
        });
      } else if (
        error.message.includes("is invalid") &&
        error.message.includes("Server names must only contain")
      ) {
        // Handle invalid server name format
        editForm.setError("name", {
          type: "manual",
          message: error.message,
        });
        toast.error(t("mcp-servers:invalidServerName"), {
          description: t("mcp-servers:invalidServerNameDesc"),
        });
      } else {
        // Generic error handling
        toast.error(t("mcp-servers:serverUpdateError"), {
          description: error.message || t("common:unexpectedError"),
        });
      }
    },
    onSettled: () => {
      setIsUpdating(false);
    },
  });

  const editForm = useForm<EditServerFormData>({
    resolver: createTranslatedZodResolver(EditServerFormSchema, t),
    defaultValues: {
      name: "",
      description: "",
      type: McpServerTypeEnum.enum.STDIO,
      command: "",
      args: "",
      url: "",
      bearerToken: "",
      headers: "",
      forward_headers: "",
      env: "",
      user_id: undefined,
      oauth_client_id: "",
      oauth_client_secret: "",
      oauth_authorization_endpoint: "",
      oauth_token_endpoint: "",
      oauth_scope: "",
      oauth_token_endpoint_auth_method: "none",
    },
  });

  // Pull existing pre-registered OAuth client info so the edit form prefills
  // (and the section opens by default when any value is set).
  const existingOauthQuery = trpc.frontend.oauth.get.useQuery(
    { mcp_server_uuid: server?.uuid ?? "" },
    {
      enabled: Boolean(server?.uuid && isOpen),
      retry: false,
    },
  );

  // Watch for type changes in edit form and clear irrelevant fields
  useEffect(() => {
    const subscription = editForm.watch((value, { name }) => {
      if (name === "type" && value.type) {
        if (value.type === McpServerTypeEnum.enum.STDIO) {
          // Clear URL, bearer token, headers, forward headers, and pre-registered
          // OAuth fields when switching to stdio
          editForm.setValue("url", "");
          editForm.setValue("bearerToken", "");
          editForm.setValue("headers", "");
          editForm.setValue("forward_headers", "");
          editForm.setValue("oauth_client_id", "");
          editForm.setValue("oauth_client_secret", "");
          editForm.setValue("oauth_authorization_endpoint", "");
          editForm.setValue("oauth_token_endpoint", "");
          editForm.setValue("oauth_scope", "");
          editForm.setValue("oauth_token_endpoint_auth_method", "none");
        } else if (
          value.type === McpServerTypeEnum.enum.SSE ||
          value.type === McpServerTypeEnum.enum.STREAMABLE_HTTP
        ) {
          // Clear command, args, and env when switching to sse or streamable_http
          editForm.setValue("command", "");
          editForm.setValue("args", "");
          editForm.setValue("env", "");
        }
      }
    });
    return () => subscription.unsubscribe();
  }, [editForm]);

  // Pre-populate form when server changes (and re-pull existing OAuth client
  // information from the matching oauth_sessions row, if any).
  useEffect(() => {
    if (server && isOpen) {
      setValues(server.template_values ?? {});
      const existingClient =
        existingOauthQuery.data && existingOauthQuery.data.success
          ? (existingOauthQuery.data.data.client_information as
              | (Record<string, unknown> & {
                  client_id?: string;
                  client_secret?: string;
                  scope?: string;
                  authorization_endpoint?: string;
                  token_endpoint?: string;
                  token_endpoint_auth_method?: string;
                })
              | null)
          : null;

      editForm.reset({
        name: server.name,
        description: server.description || "",
        type: server.type,
        command: server.command || "",
        args: formatArgs(server.args),
        url: server.url || "",
        bearerToken: server.bearerToken || "",
        headers: formatKeyValueLines(server.headers),
        forward_headers: formatForwardHeaders(server.forward_headers || {}),
        env: formatKeyValueLines(server.env),
        user_id: server.user_id,
        oauth_client_id: existingClient?.client_id ?? "",
        oauth_client_secret: existingClient?.client_secret ?? "",
        oauth_authorization_endpoint:
          existingClient?.authorization_endpoint ?? "",
        oauth_token_endpoint: existingClient?.token_endpoint ?? "",
        oauth_scope: existingClient?.scope ?? "",
        oauth_token_endpoint_auth_method:
          (existingClient?.token_endpoint_auth_method as
            | "none"
            | "client_secret_basic"
            | "client_secret_post"
            | undefined) ?? "none",
      });
    }
  }, [server, isOpen, editForm, existingOauthQuery.data]);

  // Handle edit server
  const handleEditServer = async (data: EditServerFormData) => {
    if (!server) return;

    setIsUpdating(true);
    try {
      // Only fields the user changed are re-parsed: re-serializing untouched
      // arguments, environment or headers could alter them (and trip the
      // STDIO permission check for people who cannot edit those fields).
      const dirty = editForm.formState.dirtyFields as Record<string, unknown>;
      const argsArray = dirty.args ? parseArgs(data.args ?? "") : server.args;
      const envObject = dirty.env
        ? parseKeyValueLines(data.env ?? "")
        : server.env;
      const headersObject = dirty.headers
        ? parseKeyValueLines(data.headers ?? "")
        : server.headers;

      // Only attach the pre-registered OAuth payload when the user actually
      // touched the Advanced OAuth section. Otherwise an unrelated edit
      // (e.g. fixing a typo in the description) would re-derive
      // `oauth_sessions.client_information` and potentially clobber an
      // SDK-populated row from a prior dynamic-registration flow.
      const isHttpServer =
        data.type === McpServerTypeEnum.enum.SSE ||
        data.type === McpServerTypeEnum.enum.STREAMABLE_HTTP;
      const oauthSectionTouched = Boolean(
        dirty.oauth_client_id ||
        dirty.oauth_client_secret ||
        dirty.oauth_authorization_endpoint ||
        dirty.oauth_token_endpoint ||
        dirty.oauth_scope ||
        dirty.oauth_token_endpoint_auth_method,
      );
      const oauthClientInfo =
        isHttpServer && oauthSectionTouched
          ? {
              client_id: data.oauth_client_id?.trim() || undefined,
              client_secret: data.oauth_client_secret || undefined,
              authorization_endpoint:
                data.oauth_authorization_endpoint || undefined,
              token_endpoint: data.oauth_token_endpoint || undefined,
              scope: data.oauth_scope || undefined,
              token_endpoint_auth_method:
                data.oauth_token_endpoint_auth_method || "none",
            }
          : undefined;

      // Create the API request payload
      const apiPayload: UpdateMcpServerRequest = {
        uuid: server.uuid,
        name: data.name,
        description: data.description,
        type: data.type,
        command: data.command,
        args: argsArray,
        env: envObject,
        url: data.url,
        bearerToken: data.bearerToken,
        headers: headersObject,
        forward_headers: dirty.forward_headers
          ? parseForwardHeaders(data.forward_headers ?? "")
          : (server.forward_headers ?? {}),
        user_id: data.user_id,
        oauth_client_info: oauthClientInfo,
        ...(template && { template_values: values }),
      };

      // Use tRPC mutation instead of direct fetch
      updateServerMutation.mutate(apiPayload);
    } catch (error) {
      setIsUpdating(false);
      console.error("Error preparing server data:", error);
      toast.error(t("mcp-servers:serverUpdateError"), {
        description:
          error instanceof Error ? error.message : t("common:unexpectedError"),
      });
    }
  };

  const handleClose = () => {
    onClose();
    editForm.reset();
  };

  const isRemote = editForm.watch("type") !== McpServerTypeEnum.enum.STDIO;

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[500px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("mcp-servers:editServer")}</DialogTitle>
          <DialogDescription>
            {t("mcp-servers:editServerDescription")}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={editForm.handleSubmit(handleEditServer)}
          className="min-w-0 space-y-4"
        >
          <div className="flex flex-col gap-2">
            <label htmlFor="edit-name" className="text-sm font-medium">
              {t("mcp-servers:name")}
            </label>
            <Input
              id="edit-name"
              {...editForm.register("name")}
              placeholder={t("mcp-servers:namePlaceholder")}
            />
            {editForm.formState.errors.name && (
              <p className="text-sm text-red-500">
                {editForm.formState.errors.name.message}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="edit-description" className="text-sm font-medium">
              {t("mcp-servers:descriptionLabel")}
            </label>
            <Input
              id="edit-description"
              {...editForm.register("description")}
              placeholder={t("mcp-servers:descriptionPlaceholder")}
            />
          </div>

          {isAdmin && me && (
            <div className="flex flex-col gap-2">
              <label
                htmlFor="edit-server-owner"
                className="text-sm font-medium"
              >
                {t("access:ownership.label")}
              </label>
              <OwnerTransferSelect
                id="edit-server-owner"
                value={editForm.watch("user_id")}
                onChange={(value) => editForm.setValue("user_id", value)}
                currentOwner={server?.owner}
                currentUserId={me.userId}
              />
            </div>
          )}

          {template && (
            <>
              <p className="text-sm text-muted-foreground">
                {t("templates:server.editHelp", { name: template.name })}
              </p>
              <ServerValuesFields
                idPrefix="edit-value"
                variables={template.variables}
                values={values}
                missing={template.missing}
                onChange={setValues}
              />
            </>
          )}

          {!template && (
            <div className="flex flex-col gap-2">
              <label htmlFor="edit-server-type" className="text-sm font-medium">
                {t("mcp-servers:type")}
              </label>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    id="edit-server-type"
                    variant="outline"
                    className="w-full justify-between"
                    type="button"
                    disabled={stdioLocked}
                  >
                    {editForm.watch("type") === McpServerTypeEnum.enum.STDIO
                      ? t("mcp-servers:stdio")
                      : editForm.watch("type") === McpServerTypeEnum.enum.SSE
                        ? t("mcp-servers:sse")
                        : editForm.watch("type") ===
                            McpServerTypeEnum.enum.STREAMABLE_HTTP
                          ? "Streamable HTTP"
                          : t("mcp-servers:selectType")}
                    <ChevronDown className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-[var(--radix-dropdown-menu-trigger-width)]">
                  <DropdownMenuItem
                    disabled={!canEditStdio}
                    onClick={() =>
                      editForm.setValue("type", McpServerTypeEnum.enum.STDIO)
                    }
                  >
                    {t("mcp-servers:stdio")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      editForm.setValue("type", McpServerTypeEnum.enum.SSE)
                    }
                  >
                    {t("mcp-servers:sse")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      editForm.setValue(
                        "type",
                        McpServerTypeEnum.enum.STREAMABLE_HTTP,
                      )
                    }
                  >
                    Streamable HTTP
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}

          {!template &&
            editForm.watch("type") === McpServerTypeEnum.enum.STDIO && (
              <fieldset disabled={stdioLocked} className="min-w-0 space-y-4">
                {stdioLocked && (
                  <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                    {t("access:stdioLocked")}
                  </p>
                )}
                <div className="flex flex-col gap-2">
                  <label htmlFor="edit-command" className="text-sm font-medium">
                    {t("mcp-servers:command")}
                  </label>
                  <Input
                    id="edit-command"
                    {...editForm.register("command")}
                    placeholder={t("mcp-servers:commandPlaceholder")}
                  />
                  {editForm.formState.errors.command && (
                    <p className="text-sm text-red-500">
                      {editForm.formState.errors.command.message}
                    </p>
                  )}
                </div>

                <div className="flex flex-col gap-2">
                  <label htmlFor="edit-args" className="text-sm font-medium">
                    {t("mcp-servers:args")}
                  </label>
                  <Input
                    id="edit-args"
                    {...editForm.register("args")}
                    placeholder={t("mcp-servers:argsPlaceholder")}
                  />
                  <p className="text-xs text-muted-foreground">
                    {t("mcp-servers:argsHelp")}
                  </p>
                </div>

                <div className="flex flex-col gap-2">
                  <label htmlFor="edit-env" className="text-sm font-medium">
                    {t("mcp-servers:env")}
                  </label>
                  <Textarea
                    id="edit-env"
                    {...editForm.register("env")}
                    placeholder={t("mcp-servers:envPlaceholder")}
                    className="h-24 whitespace-pre-wrap break-all overflow-x-hidden"
                  />
                  <p className="text-xs text-muted-foreground">
                    {t("mcp-servers:envHelp")}
                  </p>
                </div>
              </fieldset>
            )}

          {!template && isRemote && (
            <>
              <div className="flex flex-col gap-2">
                <label htmlFor="edit-url" className="text-sm font-medium">
                  {t("mcp-servers:url")}
                </label>
                <Input
                  id="edit-url"
                  {...editForm.register("url")}
                  placeholder={t("mcp-servers:urlPlaceholder")}
                />
                {editForm.formState.errors.url && (
                  <p className="text-sm text-red-500">
                    {editForm.formState.errors.url.message}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <label
                  htmlFor="edit-bearerToken"
                  className="text-sm font-medium"
                >
                  {t("mcp-servers:bearerToken")}
                </label>
                <Input
                  id="edit-bearerToken"
                  {...editForm.register("bearerToken")}
                  placeholder={t("mcp-servers:bearerTokenPlaceholder")}
                  type="password"
                />
              </div>

              <div className="flex flex-col gap-2">
                <label htmlFor="edit-headers" className="text-sm font-medium">
                  {t("mcp-servers:headers")}
                </label>
                <Textarea
                  id="edit-headers"
                  {...editForm.register("headers")}
                  placeholder={t("mcp-servers:headersPlaceholder")}
                  className="h-24 whitespace-pre-wrap break-all overflow-x-hidden"
                />
                <p className="text-xs text-muted-foreground">
                  One header per line in KEY=VALUE format
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <label
                  htmlFor="edit-forward-headers"
                  className="text-sm font-medium"
                >
                  {t("mcp-servers:forwardHeaders")}
                </label>
                <Textarea
                  id="edit-forward-headers"
                  {...editForm.register("forward_headers")}
                  placeholder={t("mcp-servers:forwardHeadersPlaceholder")}
                  className="h-24 whitespace-pre-wrap break-all overflow-x-hidden"
                />
                <p className="text-xs text-muted-foreground">
                  {t("mcp-servers:forwardHeadersHelp")}
                </p>
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  {t("mcp-servers:forwardHeadersWarning")}
                </p>
                {editForm.formState.errors.forward_headers && (
                  <p className="text-sm text-red-500">
                    {editForm.formState.errors.forward_headers.message ||
                      t("mcp-servers:forwardHeadersInvalid")}
                  </p>
                )}
              </div>
            </>
          )}

          {isRemote && (
            <AdvancedOAuthSection
              form={
                editForm as unknown as Parameters<
                  typeof AdvancedOAuthSection
                >[0]["form"]
              }
              idPrefix="edit"
              defaultOpen={Boolean(
                existingOauthQuery.data?.success &&
                (
                  existingOauthQuery.data.data.client_information as {
                    client_id?: string;
                  } | null
                )?.client_id,
              )}
            />
          )}

          <div className="flex justify-end space-x-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              disabled={isUpdating}
            >
              {t("common:cancel")}
            </Button>
            <Button type="submit" disabled={isUpdating}>
              {isUpdating ? t("common:updating") : t("common:update")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
