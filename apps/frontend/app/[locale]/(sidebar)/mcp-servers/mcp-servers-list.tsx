"use client";

import type { McpServer } from "@repo/zod-types";
import {
  ColumnDef,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  SortingState,
  useReactTable,
} from "@tanstack/react-table";
import {
  Copy,
  Edit,
  Eye,
  FileText,
  LayoutTemplate,
  Lock,
  MoreHorizontal,
  SearchCode,
  Server,
  Share2,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AccessBadge } from "@/components/access/access-badges";
import { OwnerLabel } from "@/components/access/owner-label";
import { ShareDialog } from "@/components/access/share-dialog";
import {
  DataTable,
  SortableHeader,
  TableSearch,
} from "@/components/data-table";
import { ShortDate } from "@/components/date-time";
import { EditMcpServer } from "@/components/edit-mcp-server";
import { Link } from "@/components/link";
import {
  HEALTH_ORDER,
  HealthChip,
} from "@/components/mcp-servers/server-health";
import {
  VersionChange,
  VersionStatusChip,
} from "@/components/mcp-updates/version-status";
import { McpServersListSkeleton } from "@/components/skeletons/mcp-servers-list-skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { hasAccessLevel, useAccess } from "@/hooks/useAccess";
import { useCopy } from "@/hooks/useCopy";
import { useRouter } from "@/hooks/useRouter";
import { useServerVersions } from "@/hooks/useServerVersions";
import { useTranslations } from "@/hooks/useTranslations";
import { serverToConfig } from "@/lib/server-export";
import { canBecomeTemplate } from "@/lib/server-templates";
import { hasUpdate, isWorking, needsAttention } from "@/lib/server-versions";
import { trpc } from "@/lib/trpc";

interface McpServersListProps {
  onRefresh?: () => void;
}

export function McpServersList({ onRefresh }: McpServersListProps) {
  const { t } = useTranslations();
  const copy = useCopy();
  const router = useRouter();
  const { me, can, isAdmin } = useAccess();
  const [serverToShare, setServerToShare] = useState<McpServer | null>(null);
  // Administrators: also look at the personal servers of other users
  const [showOthers, setShowOthers] = useState(false);
  const includeOthers = isAdmin && showOthers;
  const [sorting, setSorting] = useState<SortingState>([
    {
      id: "created_at",
      desc: true,
    },
  ]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [serverToDelete, setServerToDelete] = useState<McpServer | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [serverToEdit, setServerToEdit] = useState<McpServer | null>(null);

  // Get tRPC utils for cache invalidation
  const utils = trpc.useUtils();

  // Use tRPC query for data fetching
  const {
    data: serversResponse,
    error,
    isLoading,
    refetch,
  } = trpc.frontend.mcpServers.list.useQuery(
    includeOthers ? { includeOthers: true } : undefined,
  );

  // tRPC mutation for deleting server
  const deleteServerMutation = trpc.frontend.mcpServers.delete.useMutation({
    onSuccess: (result) => {
      // Check if the operation was actually successful
      if (result.success) {
        // Invalidate and refetch the server list
        utils.frontend.mcpServers.list.invalidate();
        utils.frontend.mcpUpdates.invalidate();
        // It is gone from the namespaces too
        utils.frontend.namespaces.invalidate();
        setDeleteDialogOpen(false);
        setServerToDelete(null);
        toast.success(t("mcp-servers:list.deleteServerSuccess"));
      } else {
        // Handle business logic failures
        console.error("Delete failed:", result.message);
        toast.error(t("mcp-servers:list.deleteServerError"), {
          description:
            result.message || t("mcp-servers:list.deleteServerError"),
        });
      }
    },
    onError: (error) => {
      console.error("Error deleting server:", error);
      toast.error(t("mcp-servers:list.deleteServerError"), {
        description: error.message,
      });
    },
    onSettled: () => {
      setIsDeleting(false);
    },
  });

  const servers = serversResponse?.success ? serversResponse.data : [];
  const { data: serverVersions } = useServerVersions();
  const versions = new Map(
    serverVersions?.map((version) => [version.serverUuid, version]),
  );

  // Handle delete server
  const handleDeleteServer = async (server: McpServer) => {
    setIsDeleting(true);
    deleteServerMutation.mutate({
      uuid: server.uuid,
    });
  };

  // Handle successful edit
  const handleEditSuccess = () => {
    // Invalidate and refetch the server list
    utils.frontend.mcpServers.list.invalidate();
    setEditDialogOpen(false);
    setServerToEdit(null);
  };

  const columns: ColumnDef<McpServer>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => (
        <SortableHeader column={column}>{t("common:name")}</SortableHeader>
      ),
      cell: ({ row }) => {
        const server = row.original;
        // Listed for an administrator without any access to it
        if (!server.access) {
          return (
            <div className="space-y-1">
              <div className="font-medium break-words">{server.name}</div>
              <Badge
                variant="outline"
                className="text-muted-foreground"
                title={t("mcp-servers:list.readOnlyOtherHint")}
              >
                <Lock aria-hidden />
                {t("mcp-servers:list.readOnlyOther")}
              </Badge>
            </div>
          );
        }
        return (
          <div className="space-y-1">
            <Link
              href={`/mcp-servers/${server.uuid}`}
              className="font-medium break-words underline-offset-4 hover:underline"
            >
              {server.name}
            </Link>
            {server.template && (
              <div className="flex flex-wrap gap-1">
                <Badge
                  variant="outline"
                  className="max-w-full shrink font-normal text-muted-foreground"
                >
                  <LayoutTemplate aria-hidden />
                  <span className="truncate">{server.template.name}</span>
                  <span className="sr-only">
                    {t("templates:server.badge", {
                      name: server.template.name,
                    })}
                  </span>
                </Badge>
                {server.template.missing.length > 0 && (
                  <Badge variant="warning">
                    {t("templates:server.incomplete")}
                  </Badge>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    {
      accessorKey: "type",
      meta: { shownFrom: "md" },
      header: ({ column }) => (
        <SortableHeader column={column}>{t("common:type")}</SortableHeader>
      ),
      cell: ({ row }) => (
        <Badge variant="info">{row.original.type.toUpperCase()}</Badge>
      ),
    },
    {
      id: "version",
      accessorFn: (server) => versions.get(server.uuid)?.currentVersion ?? "",
      meta: { shownFrom: "sm" },
      header: t("updates:columns.version"),
      cell: ({ row }) => {
        const version = versions.get(row.original.uuid);
        if (!version) return null;
        const outdated = hasUpdate(version);
        return (
          <div className="flex flex-col items-start gap-1 text-sm">
            <VersionChange
              from={version.currentVersion ?? version.reportedVersion}
              to={outdated ? version.latestVersion : null}
              change={version.change}
            />
            {(outdated || needsAttention(version) || isWorking(version)) && (
              <VersionStatusChip server={version} />
            )}
          </div>
        );
      },
    },
    {
      id: "health",
      accessorFn: ({ health }) =>
        health ? HEALTH_ORDER.indexOf(health.status) : HEALTH_ORDER.length,
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("mcp-servers:health.title")}
        </SortableHeader>
      ),
      cell: ({ row }) => {
        const health = row.original.health;
        if (!health) return null;
        return (
          <div className="space-y-1">
            <HealthChip status={health.status} />
            {health.lastError && (
              <p
                className="hidden max-w-60 truncate text-xs text-muted-foreground @3xl/table:block"
                title={health.lastError}
              >
                {health.lastError.split("\n")[0]}
              </p>
            )}
          </div>
        );
      },
    },
    {
      id: "owner",
      accessorFn: (server) =>
        server.owner?.name ?? t("access:owner.organization"),
      meta: { shownFrom: "md" },
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("access:owner.column")}
        </SortableHeader>
      ),
      cell: ({ row }) => {
        const server = row.original;
        return (
          <div className="flex flex-col items-start gap-1">
            <OwnerLabel owner={server.owner} currentUserId={me?.userId} />
            {server.access?.reason === "share" && (
              <AccessBadge access={server.access} />
            )}
            {(server.shareCount ?? 0) > 0 &&
              hasAccessLevel(server.access, "manage") && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Share2 className="size-3" aria-hidden />
                  {t("access:share.sharedWith", {
                    count: server.shareCount ?? 0,
                  })}
                </span>
              )}
          </div>
        );
      },
    },
    {
      id: "details",
      enableGlobalFilter: false,
      meta: { shownFrom: "lg" },
      header: t("mcp-servers:list.configuration"),
      cell: ({ row }) => {
        const { command, args, url, env } = row.original;
        const variables = Object.keys(env).length;
        return (
          <div className="max-w-md space-y-1 text-xs text-muted-foreground">
            {(command || url) && (
              <p className="font-mono wrap-anywhere">
                {url || [command, ...args].join(" ")}
              </p>
            )}
            {variables > 0 && (
              <p>{t("mcp-servers:list.envVars", { count: variables })}</p>
            )}
          </div>
        );
      },
    },
    {
      accessorKey: "created_at",
      enableGlobalFilter: false,
      meta: { shownFrom: "xl" },
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("mcp-servers:list.created")}
        </SortableHeader>
      ),
      cell: ({ row }) => (
        <ShortDate
          date={row.original.created_at}
          className="text-muted-foreground"
        />
      ),
    },
    {
      id: "actions",
      header: () => (
        <span className="sr-only">{t("mcp-servers:list.actions")}</span>
      ),
      cell: ({ row }) => {
        const server = row.original;
        if (!server.access) {
          return null;
        }

        const copyServerJson = () => {
          const exportFormat = {
            mcpServers: {
              [server.name]: serverToConfig(server),
            },
          };

          const serverJson = JSON.stringify(exportFormat, null, 2);
          copy(serverJson);
        };

        const handleInspect = () => {
          router.push(
            `/mcp-inspector?server=${encodeURIComponent(server.uuid)}`,
          );
        };

        const handleViewDetails = () => {
          router.push(`/mcp-servers/${server.uuid}`);
        };

        const handleDeleteClick = () => {
          setServerToDelete(server);
          setDeleteDialogOpen(true);
        };

        const handleEditClick = () => {
          setServerToEdit(server);
          setEditDialogOpen(true);
        };

        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("common:openMenu", { name: server.name })}
              >
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => copy(server.uuid)}>
                <Copy className="mr-2 h-4 w-4" />
                {t("mcp-servers:list.copyServerUuid")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={copyServerJson}>
                <FileText className="mr-2 h-4 w-4" />
                {t("mcp-servers:list.copyServerJson")}
              </DropdownMenuItem>
              {can("inspector.use") && (
                <DropdownMenuItem onClick={handleInspect}>
                  <SearchCode className="mr-2 h-4 w-4" />
                  {t("mcp-servers:list.inspect")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={handleViewDetails}>
                <Eye className="mr-2 h-4 w-4" />
                {t("mcp-servers:list.viewDetails")}
              </DropdownMenuItem>
              {hasAccessLevel(server.access, "manage") &&
                can("resources.share") && (
                  <DropdownMenuItem onClick={() => setServerToShare(server)}>
                    <Share2 className="mr-2 h-4 w-4" />
                    {t("access:share.action")}
                  </DropdownMenuItem>
                )}
              {hasAccessLevel(server.access, "edit") && (
                <DropdownMenuItem onClick={handleEditClick}>
                  <Edit className="mr-2 h-4 w-4" />
                  {t("mcp-servers:editServer")}
                </DropdownMenuItem>
              )}
              {can("mcp_servers.create") && canBecomeTemplate(server) && (
                <DropdownMenuItem
                  onClick={() =>
                    router.push(`/mcp-servers/templates?from=${server.uuid}`)
                  }
                >
                  <LayoutTemplate className="mr-2 h-4 w-4" />
                  {t("templates:server.create")}
                </DropdownMenuItem>
              )}
              {hasAccessLevel(server.access, "manage") && (
                <DropdownMenuItem
                  className="text-red-600 focus:text-red-600"
                  onClick={handleDeleteClick}
                >
                  <Trash2 className="mr-2 h-4 w-4 text-destructive" />
                  {t("mcp-servers:deleteServer")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];

  const table = useReactTable({
    data: servers,
    columns,
    onSortingChange: setSorting,
    onGlobalFilterChange: (value) => setGlobalFilter(value || ""),
    globalFilterFn: "includesString",
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getRowId: (row) => row.uuid,
    state: {
      sorting,
      globalFilter,
    },
  });

  // Expose mutate function for parent component
  const handleRefresh = () => {
    refetch();
    onRefresh?.();
  };

  if (error) {
    return (
      <div className="rounded-lg border border-dashed p-12 text-center">
        <div className="flex flex-col items-center justify-center mx-auto max-w-md">
          <Server className="size-12 text-red-400" />
          <h3 className="mt-4 text-lg font-semibold">
            {t("mcp-servers:list.errorLoadingTitle")}
          </h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {error.message || t("mcp-servers:list.errorLoadingDescription")}
          </p>
          <Button onClick={handleRefresh} className="mt-4" variant="outline">
            {t("mcp-servers:list.retry")}
          </Button>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return <McpServersListSkeleton />;
  }

  const othersSwitch = isAdmin && (
    <div className="flex items-center gap-2">
      <Switch
        id="mcp-servers-show-others"
        checked={showOthers}
        onCheckedChange={setShowOthers}
      />
      <Label htmlFor="mcp-servers-show-others" className="text-sm">
        {t("mcp-servers:list.showOthers")}
      </Label>
    </div>
  );

  if (servers.length === 0) {
    return (
      <div className="space-y-4">
        {othersSwitch && <div className="flex justify-end">{othersSwitch}</div>}
        <div className="rounded-lg border border-dashed p-12 text-center">
          <div className="flex flex-col items-center justify-center mx-auto max-w-md">
            <Server className="size-12 text-muted-foreground" />
            <h3 className="mt-4 text-lg font-semibold">
              {t("mcp-servers:list.noServersTitle")}
            </h3>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("mcp-servers:list.noServersDescription")}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {serverToShare && (
        <ShareDialog
          resourceType="mcp_server"
          resourceUuid={serverToShare.uuid}
          resourceName={serverToShare.name}
          open={Boolean(serverToShare)}
          onOpenChange={(open) => !open && setServerToShare(null)}
        />
      )}

      {/* Edit Server Dialog */}
      <EditMcpServer
        server={serverToEdit}
        isOpen={editDialogOpen}
        onClose={() => {
          setEditDialogOpen(false);
          setServerToEdit(null);
        }}
        onSuccess={handleEditSuccess}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("mcp-servers:list.deleteConfirmTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("mcp-servers:list.deleteConfirmDescription", {
                name: serverToDelete?.name || "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDeleteDialogOpen(false);
                setServerToDelete(null);
              }}
              disabled={isDeleting}
            >
              {t("common:cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() =>
                serverToDelete && handleDeleteServer(serverToDelete)
              }
              disabled={isDeleting}
            >
              {isDeleting
                ? t("mcp-servers:list.deleting")
                : t("mcp-servers:deleteServer")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <TableSearch
            label={t("mcp-servers:list.searchPlaceholder")}
            value={globalFilter}
            onChange={setGlobalFilter}
          />
          {othersSwitch && <div className="sm:ml-auto">{othersSwitch}</div>}
        </div>
        <DataTable table={table} empty={t("mcp-servers:list.noResults")} />
        <p className="text-right text-sm text-muted-foreground">
          {t("mcp-servers:list.totalServers", {
            count: table.getFilteredRowModel().rows.length,
          })}
        </p>
      </div>
    </>
  );
}
