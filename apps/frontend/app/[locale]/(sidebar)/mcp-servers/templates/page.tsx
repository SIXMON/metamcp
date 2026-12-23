"use client";

import type { McpServer } from "@repo/zod-types";
import {
  ArrowLeft,
  CircleAlert,
  Copy,
  LayoutTemplate,
  MoreHorizontal,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { OwnerLabel } from "@/components/access/owner-label";
import { AddServerDialog } from "@/components/templates/add-server-dialog";
import { ConfirmDialog } from "@/components/templates/confirm-dialog";
import { PickServersDialog } from "@/components/templates/pick-servers-dialog";
import {
  type EditorTarget,
  TemplateEditor,
} from "@/components/templates/template-editor";
import {
  TemplateRecipe,
  ValueName,
} from "@/components/templates/template-recipe";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/hooks/useAccess";
import {
  useRefreshTemplates,
  useReportSaved,
} from "@/hooks/useServerTemplates";
import { useServerVersions } from "@/hooks/useServerVersions";
import { useTranslations } from "@/hooks/useTranslations";
import { getLocalizedPath } from "@/lib/i18n";
import {
  canBecomeTemplate,
  type ServerTemplate,
  similarServers,
} from "@/lib/server-templates";
import { trpc } from "@/lib/trpc";

type Dialog =
  | { kind: "editor"; target: EditorTarget }
  | { kind: "add"; template: ServerTemplate }
  | { kind: "pick" }
  | { kind: "attach"; template: ServerTemplate }
  | { kind: "delete"; template: ServerTemplate };

export default function ServerTemplatesPage() {
  const { t, locale } = useTranslations();
  const { can } = useAccess();
  const router = useRouter();
  const from = useSearchParams().get("from");
  const refresh = useRefreshTemplates();
  const reportSaved = useReportSaved();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => setDialog(null);

  const templates = trpc.frontend.serverTemplates.list.useQuery();
  const { data: listed } = trpc.frontend.mcpServers.list.useQuery();
  const { data: versions } = useServerVersions();
  const canCreate = can("mcp_servers.create");
  const candidates = canCreate
    ? (listed?.data ?? []).filter(canBecomeTemplate)
    : [];
  const suggestions = similarServers(candidates, versions ?? []);

  const failed = (description?: string) =>
    toast.error(t("templates:editor.failed"), { description });
  const draft = trpc.frontend.serverTemplates.draft.useMutation({
    onSuccess: (result, { serverUuids }) => {
      if (!result.success) return failed(result.message);
      setDialog({
        kind: "editor",
        target: {
          kind: "draft",
          draft: result,
          // Servers of the organisation can only follow one of its templates
          organisation: (listed?.data ?? []).some(
            (server) =>
              server.user_id === null && serverUuids.includes(server.uuid),
          ),
        },
      });
    },
    onError: (error) => failed(error.message),
  });
  const attach = trpc.frontend.serverTemplates.attach.useMutation({
    onSuccess: async (result) => {
      if (!result.success) return failed(result.message);
      reportSaved(t("templates:result.saved"), result);
      close();
      await refresh();
    },
    onError: (error) => failed(error.message),
  });
  const remove = trpc.frontend.serverTemplates.delete.useMutation({
    onSuccess: async (result) => {
      if (!result.success) return failed(result.message);
      toast.success(t("templates:delete.done"));
      await refresh();
    },
    onError: (error) => failed(error.message),
  });

  // Sent here by "Create a template" on a server, once
  const started = useRef(false);
  const isReady = listed !== undefined;
  useEffect(() => {
    if (!from || !isReady || started.current) return;
    started.current = true;
    draft.mutate({ serverUuids: [from] });
    router.replace(getLocalizedPath("/mcp-servers/templates", locale));
  }, [draft, from, isReady, locale, router]);

  const attached = dialog?.kind === "attach" ? dialog.template : null;

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <Button variant="ghost" size="sm" className="-ml-2" asChild>
          <Link href={getLocalizedPath("/mcp-servers", locale)}>
            <ArrowLeft aria-hidden />
            {t("mcp-servers:title")}
          </Link>
        </Button>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <LayoutTemplate
              className="size-8 shrink-0 text-primary"
              aria-hidden
            />
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-balance">
                {t("templates:title")}
              </h1>
              <p className="max-w-prose text-muted-foreground">
                {t("templates:description")}
              </p>
            </div>
          </div>
          {canCreate && (
            <div className="flex shrink-0 flex-wrap gap-2">
              {candidates.length > 0 && (
                <Button
                  variant="outline"
                  onClick={() => setDialog({ kind: "pick" })}
                >
                  <Copy aria-hidden />
                  {t("templates:fromServers")}
                </Button>
              )}
              <Button
                onClick={() =>
                  setDialog({ kind: "editor", target: { kind: "new" } })
                }
              >
                <Plus aria-hidden />
                {t("templates:new")}
              </Button>
            </div>
          )}
        </div>
      </div>

      {suggestions.map((group) => (
        <Suggestion
          key={group.servers[0]?.uuid}
          group={group}
          isPending={draft.isPending}
          onAccept={() =>
            draft.mutate({
              serverUuids: group.servers.map(({ uuid }) => uuid),
            })
          }
        />
      ))}

      {templates.isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-48 w-full rounded-lg" />
          <Skeleton className="h-48 w-full rounded-lg" />
        </div>
      ) : templates.error ? (
        <EmptyState
          title={t("templates:loadError")}
          description={templates.error.message}
        >
          <Button variant="outline" onClick={() => templates.refetch()}>
            {t("templates:retry")}
          </Button>
        </EmptyState>
      ) : templates.data?.length === 0 ? (
        <EmptyState
          title={t("templates:empty.title")}
          description={t("templates:empty.description")}
        />
      ) : (
        <ul className="space-y-4">
          {templates.data?.map((template) => (
            <TemplateCard
              key={template.uuid}
              template={template}
              onOpen={setDialog}
            />
          ))}
        </ul>
      )}

      <TemplateEditor
        target={dialog?.kind === "editor" ? dialog.target : null}
        onClose={close}
      />
      <AddServerDialog
        template={dialog?.kind === "add" ? dialog.template : null}
        onClose={close}
      />
      <PickServersDialog
        open={dialog?.kind === "pick"}
        servers={candidates}
        description={t("templates:pick.description")}
        submitLabel={t("templates:pick.continue")}
        isPending={draft.isPending}
        onSubmit={(serverUuids) => draft.mutate({ serverUuids })}
        onClose={close}
      />
      <PickServersDialog
        open={attached !== null}
        servers={
          attached ? candidates.filter((one) => canFollow(one, attached)) : []
        }
        description={t("templates:pick.attachDescription")}
        submitLabel={t("templates:pick.attach")}
        isPending={attach.isPending}
        onSubmit={(serverUuids) =>
          attached && attach.mutate({ uuid: attached.uuid, serverUuids })
        }
        onClose={close}
      />
      <ConfirmDialog
        open={dialog?.kind === "delete"}
        title={t("templates:delete.title", {
          name: dialog?.kind === "delete" ? dialog.template.name : "",
        })}
        description={t("templates:delete.description")}
        action={t("templates:delete.confirm")}
        onConfirm={() =>
          dialog?.kind === "delete" &&
          remove.mutate({ uuid: dialog.template.uuid })
        }
        onClose={close}
      />
    </div>
  );
}

const canFollow = (server: McpServer, template: ServerTemplate): boolean =>
  server.type === template.type &&
  (server.command ?? "") === (template.command ?? "") &&
  (!template.owner || template.owner.id === server.user_id);

function Suggestion({
  group,
  isPending,
  onAccept,
}: {
  group: ReturnType<typeof similarServers>[number];
  isPending: boolean;
  onAccept: () => void;
}) {
  const { t } = useTranslations();
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-tone-editor/25 bg-tone-editor/5 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-1 text-sm">
        <p className="font-medium">
          {t("templates:suggestion.title", {
            count: group.servers.length,
            name: group.packageName,
          })}
        </p>
        <p className="text-muted-foreground">
          {group.servers.map(({ name }) => name).join(", ")}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={isPending}
        onClick={onAccept}
      >
        {t("templates:suggestion.action")}
      </Button>
    </section>
  );
}

function TemplateCard({
  template,
  onOpen,
}: {
  template: ServerTemplate;
  onOpen: (dialog: Dialog) => void;
}) {
  const { t, locale } = useTranslations();
  const { me } = useAccess();
  const titleId = `template-${template.uuid}`;
  const hidden = template.serverCount - template.servers.length;
  const waiting = template.servers.filter(({ missing }) => missing.length > 0);
  return (
    <li>
      <article
        aria-labelledby={titleId}
        className="space-y-4 rounded-lg border p-5"
      >
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 id={titleId} className="text-lg font-semibold">
                {template.name}
              </h2>
              <Badge variant="info">{template.type}</Badge>
              <OwnerLabel owner={template.owner} currentUserId={me?.userId} />
            </div>
            {template.description && (
              <p className="max-w-prose text-sm text-muted-foreground">
                {template.description}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {template.canUse && (
              <Button
                size="sm"
                onClick={() => onOpen({ kind: "add", template })}
              >
                <Plus aria-hidden />
                {t("mcp-servers:addServer")}
              </Button>
            )}
            {template.canManage && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={t("templates:card.more", {
                      name: template.name,
                    })}
                  >
                    <MoreHorizontal aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={() =>
                      onOpen({
                        kind: "editor",
                        target: { kind: "edit", template },
                      })
                    }
                  >
                    {t("templates:card.edit")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => onOpen({ kind: "attach", template })}
                  >
                    {t("templates:card.attach")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => onOpen({ kind: "delete", template })}
                  >
                    {t("templates:card.delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </header>

        {template.config ? (
          <TemplateRecipe config={template.config} />
        ) : (
          template.variables.length > 0 && (
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {t("templates:card.asks")}
              {template.variables.map(({ name }) => (
                <ValueName key={name} name={name} />
              ))}
            </p>
          )
        )}

        <footer className="space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {template.servers.length === 0 && hidden === 0 && (
              <span className="text-muted-foreground">
                {t("templates:card.noServers")}
              </span>
            )}
            {template.servers.map((server) => (
              <Link
                key={server.uuid}
                href={getLocalizedPath(`/mcp-servers/${server.uuid}`, locale)}
                className="font-medium underline-offset-4 hover:underline"
              >
                {server.name}
              </Link>
            ))}
            {hidden > 0 && (
              <span className="text-muted-foreground">
                {t("templates:card.hidden", { count: hidden })}
              </span>
            )}
          </div>
          {waiting.map((server) => (
            <p
              key={server.uuid}
              className="flex items-start gap-2 text-tone-admin"
            >
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t("templates:card.waiting", {
                name: server.name,
                values: server.missing.join(", "),
              })}
            </p>
          ))}
        </footer>
      </article>
    </li>
  );
}

function EmptyState({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-12 text-center">
      <LayoutTemplate className="size-10 text-muted-foreground" aria-hidden />
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{description}</p>
      {children}
    </div>
  );
}
