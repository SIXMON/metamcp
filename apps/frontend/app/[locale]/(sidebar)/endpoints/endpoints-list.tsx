"use client";

import type { EndpointWithNamespace } from "@repo/zod-types";
import {
  type ColumnDef,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import {
  Copy,
  Globe,
  KeyRound,
  Link as LinkIcon,
  LogIn,
  MoreHorizontal,
  Pencil,
  PlugZap,
  Search,
  Settings,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AccessBadge } from "@/components/access/access-badges";
import { OwnerLabel } from "@/components/access/owner-label";
import {
  DataTable,
  SortableHeader,
  TableSearch,
} from "@/components/data-table";
import { ShortDate } from "@/components/date-time";
import { ConnectDialog } from "@/components/endpoints/connect-client";
import { EndpointDialog } from "@/components/endpoints/endpoint-dialog";
import { Link } from "@/components/link";
import { StatusChip } from "@/components/status-chip";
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
import { Skeleton } from "@/components/ui/skeleton";
import { hasAccessLevel, useAccess } from "@/hooks/useAccess";
import { useCopy } from "@/hooks/useCopy";
import { useTranslations } from "@/hooks/useTranslations";
import { endpointUrls } from "@/lib/client-config";
import { getAppUrl } from "@/lib/env";
import { trpc } from "@/lib/trpc";

/** Who can use an endpoint, and what it adds to its namespace. */
function EndpointMarks({ endpoint }: { endpoint: EndpointWithNamespace }) {
  const { t } = useTranslations();
  return (
    <div className="flex flex-wrap gap-1.5">
      {endpoint.enable_api_key_auth && (
        <StatusChip tone="quiet" icon={KeyRound}>
          {t("endpoints:marks.apiKey")}
        </StatusChip>
      )}
      {endpoint.enable_oauth && (
        <StatusChip tone="quiet" icon={LogIn}>
          OAuth
        </StatusChip>
      )}
      {!endpoint.enable_api_key_auth && !endpoint.enable_oauth && (
        <StatusChip tone="danger" icon={Globe} hint={t("endpoints:openToAll")}>
          {t("endpoints:marks.open")}
        </StatusChip>
      )}
      {endpoint.enable_tool_search && (
        <StatusChip
          tone="quiet"
          icon={Search}
          hint={t("endpoints:toolSearchDescription")}
        >
          {t("endpoints:marks.toolSearch")}
        </StatusChip>
      )}
      {endpoint.enable_metamcp_admin_tools && (
        <StatusChip
          tone="review"
          icon={Settings}
          hint={t("endpoints:enableMetamcpAdminToolsDescription")}
        >
          {t("endpoints:marks.adminTools")}
        </StatusChip>
      )}
    </div>
  );
}

export function EndpointsList() {
  const { t } = useTranslations();
  const copy = useCopy();
  const { me } = useAccess();
  const utils = trpc.useUtils();
  const [sorting, setSorting] = useState<SortingState>([
    { id: "name", desc: false },
  ]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [toConnect, setToConnect] = useState<EndpointWithNamespace>();
  const [toEdit, setToEdit] = useState<EndpointWithNamespace>();
  const [toDelete, setToDelete] = useState<EndpointWithNamespace>();

  const { data, isLoading, error } = trpc.frontend.endpoints.list.useQuery();
  const deleteFailed = (message?: string) =>
    toast.error(t("endpoints:list.deleteError"), {
      description: message || t("common:unexpectedError"),
    });
  const remove = trpc.frontend.endpoints.delete.useMutation({
    onSuccess: (result) => {
      if (!result.success) return deleteFailed(result.message);
      toast.success(t("endpoints:list.deleteSuccess"));
      utils.frontend.endpoints.list.invalidate();
      utils.frontend.mcpServers.list.invalidate();
      setToDelete(undefined);
    },
    onError: (failure) => deleteFailed(failure.message),
  });

  const columns: ColumnDef<EndpointWithNamespace>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => (
        <SortableHeader column={column}>{t("common:name")}</SortableHeader>
      ),
      cell: ({ row: { original: endpoint } }) => {
        const url = endpointUrls(getAppUrl(), endpoint.name).http;
        return (
          <div className="space-y-1.5">
            <p className="font-medium break-words">{endpoint.name}</p>
            {endpoint.description && (
              <p className="line-clamp-2 max-w-prose text-sm text-muted-foreground">
                {endpoint.description}
              </p>
            )}
            <div className="flex items-center gap-1">
              <code className="font-mono text-xs break-all text-muted-foreground">
                {url}
              </code>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 shrink-0"
                aria-label={t("endpoints:list.copyUrl", {
                  name: endpoint.name,
                })}
                onClick={() => copy(url)}
              >
                <Copy aria-hidden />
              </Button>
            </div>
            <EndpointMarks endpoint={endpoint} />
          </div>
        );
      },
    },
    {
      id: "namespace",
      accessorFn: (endpoint) => endpoint.namespace.name,
      meta: { shownFrom: "sm" },
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("endpoints:namespace")}
        </SortableHeader>
      ),
      cell: ({ row: { original: endpoint } }) => (
        <Link
          href={`/namespaces/${endpoint.namespace.uuid}`}
          className="break-words underline-offset-4 hover:underline"
        >
          {endpoint.namespace.name}
        </Link>
      ),
    },
    {
      id: "owner",
      meta: { shownFrom: "md" },
      header: t("access:owner.column"),
      cell: ({ row: { original: endpoint } }) => (
        <div className="flex flex-col items-start gap-1">
          <OwnerLabel owner={endpoint.owner} currentUserId={me?.userId} />
          {endpoint.access?.reason === "share" && (
            <AccessBadge access={endpoint.access} />
          )}
        </div>
      ),
    },
    {
      accessorKey: "created_at",
      enableGlobalFilter: false,
      meta: { shownFrom: "lg" },
      header: ({ column }) => (
        <SortableHeader column={column}>{t("common:created")}</SortableHeader>
      ),
      cell: ({ row: { original: endpoint } }) => (
        <ShortDate
          date={endpoint.created_at}
          className="text-muted-foreground"
        />
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">{t("common:actions")}</span>,
      cell: ({ row: { original: endpoint } }) => {
        const canManage = hasAccessLevel(endpoint.access, "manage");
        return (
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setToConnect(endpoint)}
            >
              <PlugZap aria-hidden />
              {t("endpoints:list.connect")}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("common:openMenu", { name: endpoint.name })}
                >
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canManage && (
                  <DropdownMenuItem onClick={() => setToEdit(endpoint)}>
                    <Pencil aria-hidden />
                    {t("endpoints:list.editEndpoint")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => copy(endpoint.uuid)}>
                  <Copy aria-hidden />
                  {t("endpoints:list.copyEndpointUuid")}
                </DropdownMenuItem>
                {canManage && (
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => setToDelete(endpoint)}
                  >
                    <Trash2 aria-hidden />
                    {t("endpoints:list.deleteEndpoint")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
    },
  ];

  const table = useReactTable({
    data: data?.data ?? [],
    columns,
    getRowId: (endpoint) => endpoint.uuid,
    onSortingChange: setSorting,
    onGlobalFilterChange: (value) => setGlobalFilter(value ?? ""),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    state: { sorting, globalFilter },
  });

  if (isLoading) return <Skeleton className="h-64 w-full rounded-md" />;
  if (error) {
    return (
      <p
        role="alert"
        className="rounded-md border p-4 text-center text-sm text-destructive"
      >
        {t("endpoints:list.failedToLoad")} {error.message}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <TableSearch
        label={t("endpoints:list.searchPlaceholder")}
        value={globalFilter}
        onChange={setGlobalFilter}
      />
      <DataTable
        table={table}
        empty={
          globalFilter ? (
            t("endpoints:list.noResults")
          ) : (
            <>
              <LinkIcon className="mx-auto mb-2 size-8" aria-hidden />
              <p>{t("endpoints:list.noEndpoints")}</p>
              <p className="mt-1 text-sm">
                {t("endpoints:list.noEndpointsDescription")}
              </p>
            </>
          )
        }
      />

      <ConnectDialog
        endpoint={toConnect}
        onClose={() => setToConnect(undefined)}
      />
      <EndpointDialog
        // The form starts from the endpoint it was opened with
        key={toEdit?.uuid}
        endpoint={toEdit}
        open={!!toEdit}
        onOpenChange={(open) => !open && setToEdit(undefined)}
      />
      <Dialog
        open={!!toDelete}
        onOpenChange={(open) => !open && setToDelete(undefined)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("endpoints:list.deleteConfirmTitle")}</DialogTitle>
            <DialogDescription>
              {t("endpoints:list.deleteConfirmDescription", {
                name: toDelete?.name ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setToDelete(undefined)}
              disabled={remove.isPending}
            >
              {t("common:cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => toDelete && remove.mutate({ uuid: toDelete.uuid })}
              disabled={remove.isPending}
            >
              {t(remove.isPending ? "common:deleting" : "common:delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
