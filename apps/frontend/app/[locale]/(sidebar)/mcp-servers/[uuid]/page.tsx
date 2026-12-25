"use client";

import { type McpServer, McpServerTypeEnum } from "@repo/zod-types";
import {
  ArrowLeft,
  Pencil,
  SearchCode,
  Server,
  Share2,
  Trash2,
} from "lucide-react";
import { notFound } from "next/navigation";
import { use, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { AccessBadge } from "@/components/access/access-badges";
import { OwnerLabel } from "@/components/access/owner-label";
import { ReadOnlyBanner } from "@/components/access/read-only-banner";
import { ShareDialog } from "@/components/access/share-dialog";
import { EditMcpServer } from "@/components/edit-mcp-server";
import { Link } from "@/components/link";
import { ServerHealthCard } from "@/components/mcp-servers/server-health";
import { VersionCard } from "@/components/mcp-updates/version-card";
import { PageHeader } from "@/components/page-header";
import { FollowedTemplate } from "@/components/templates/followed-template";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { hasAccessLevel, useAccess } from "@/hooks/useAccess";
import { useConnection } from "@/hooks/useConnection";
import { useRouter } from "@/hooks/useRouter";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

import { ServerConfiguration } from "./components/server-configuration";
import { ServerTools } from "./components/server-tools";

export default function McpServerPage({
  params,
}: {
  params: Promise<{ uuid: string }>;
}) {
  const { uuid } = use(params);
  const { t } = useTranslations();
  const { data, error, isLoading, refetch } =
    trpc.frontend.mcpServers.get.useQuery({ uuid });

  if (data && !data.data) notFound();
  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-3">
        <Link href="/mcp-servers">
          <ArrowLeft aria-hidden />
          {t("mcp-servers:detail.backToServers")}
        </Link>
      </Button>
      {isLoading ? (
        <div className="space-y-6">
          <Skeleton className="h-12 w-72" />
          <Skeleton className="h-28 w-full rounded-lg" />
          <Skeleton className="h-44 w-full rounded-lg" />
          <Skeleton className="h-64 w-full rounded-lg" />
        </div>
      ) : error || !data?.data ? (
        <div role="alert" className="rounded-lg border p-8 text-center">
          <p className="font-medium">
            {t("mcp-servers:detail.errorLoadingTitle")}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{error?.message}</p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => void refetch()}
          >
            {t("mcp-servers:detail.retry")}
          </Button>
        </div>
      ) : (
        <ServerDetails server={data.data} />
      )}
    </div>
  );
}

function ServerDetails({ server }: { server: McpServer }) {
  const { t } = useTranslations();
  const { me, can } = useAccess();
  const utils = trpc.useUtils();
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const canEdit = hasAccessLevel(server.access, "edit");
  const canManage = hasAccessLevel(server.access, "manage");
  // Set aside after too many crashes: only a test brings it back
  const disabled = server.health?.disabled ?? false;

  const connection = useConnection({
    mcpServerUuid: server.uuid,
    transportType: server.type || McpServerTypeEnum.enum.STDIO,
    command: server.command || "",
    args: server.args.join(" "),
    url: server.url || "",
    env: server.env,
    bearerToken: server.bearerToken || undefined,
    allowOAuthFlow: canEdit,
    enabled: canEdit && !disabled,
  });
  const { connectionStatus, connect } = connection;

  // Once: React runs effects twice in development, and two sign-ins at the
  // same time would register two clients and mix them up
  const connectedOnce = useRef(false);
  useEffect(() => {
    if (connectedOnce.current || !canEdit || disabled) return;
    connectedOnce.current = true;
    void connect();
  }, [canEdit, disabled, connect]);

  // Connecting is how MetaMCP learns whether the server works
  useEffect(() => {
    if (["connecting", "disconnected"].includes(connectionStatus)) return;
    utils.frontend.mcpServers.get.invalidate({ uuid: server.uuid });
    utils.frontend.attention.get.invalidate();
  }, [connectionStatus, server.uuid, utils]);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Server}
        title={server.name}
        description={server.description}
      >
        {can("inspector.use") && (
          <Button asChild variant="outline" size="sm">
            <Link
              href={`/mcp-inspector?server=${encodeURIComponent(server.uuid)}`}
            >
              <SearchCode aria-hidden />
              {t("mcp-servers:list.inspect")}
            </Link>
          </Button>
        )}
        {canManage && can("resources.share") && (
          <Button variant="outline" size="sm" onClick={() => setSharing(true)}>
            <Share2 aria-hidden />
            {t("access:share.action")}
          </Button>
        )}
        {canEdit && (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            {t("common:edit")}
          </Button>
        )}
        {canManage && (
          <Button variant="outline" size="sm" onClick={() => setDeleting(true)}>
            <Trash2 className="text-destructive" aria-hidden />
            {t("common:delete")}
          </Button>
        )}
      </PageHeader>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted-foreground">
          {t("access:owner.column")}
        </span>
        <OwnerLabel owner={server.owner} currentUserId={me?.userId} />
        {server.access?.reason !== "owner" && (
          <AccessBadge access={server.access} />
        )}
      </div>
      <ReadOnlyBanner
        access={server.access}
        owner={server.owner}
        kind="mcp_server"
        secretsHidden={server.secretsRedacted}
      />

      <ServerHealthCard server={server} onConnect={() => void connect()} />
      <FollowedTemplate server={server} />
      <VersionCard uuid={server.uuid} />
      <ServerConfiguration server={server} />
      <ServerTools server={server} connection={connection} canEdit={canEdit} />

      <ShareDialog
        resourceType="mcp_server"
        resourceUuid={server.uuid}
        resourceName={server.name}
        open={sharing}
        onOpenChange={setSharing}
      />
      <EditMcpServer
        server={server}
        isOpen={editing}
        onClose={() => setEditing(false)}
        onSuccess={() => setEditing(false)}
      />
      <DeleteDialog
        server={server}
        open={deleting}
        onOpenChange={setDeleting}
      />
    </div>
  );
}

function DeleteDialog({
  server,
  open,
  onOpenChange,
}: {
  server: McpServer;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslations();
  const router = useRouter();
  const utils = trpc.useUtils();
  const failed = (message?: string) =>
    toast.error(t("mcp-servers:list.deleteServerError"), {
      description: message,
    });
  const remove = trpc.frontend.mcpServers.delete.useMutation({
    onSuccess: (result) => {
      if (!result.success) return failed(result.message);
      utils.frontend.mcpServers.list.invalidate();
      utils.frontend.namespaces.invalidate();
      utils.frontend.attention.get.invalidate();
      toast.success(t("mcp-servers:list.deleteServerSuccess"));
      router.push("/mcp-servers");
    },
    onError: (error) => failed(error.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("mcp-servers:detail.deleteConfirmTitle")}
          </DialogTitle>
          <DialogDescription>
            {t("mcp-servers:detail.deleteConfirmDescription", {
              name: server.name,
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={remove.isPending}
          >
            {t("common:cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => remove.mutate({ uuid: server.uuid })}
            disabled={remove.isPending}
          >
            {t(remove.isPending ? "common:deleting" : "common:delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
