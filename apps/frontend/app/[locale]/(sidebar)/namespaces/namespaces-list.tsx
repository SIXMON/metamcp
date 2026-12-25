"use client";

import { Namespace } from "@repo/zod-types";
import {
  ColumnDef,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  SortingState,
  useReactTable,
} from "@tanstack/react-table";
import { Eye, MoreHorizontal, Package, Share2, Trash2 } from "lucide-react";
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
import { Link } from "@/components/link";
import { NamespaceMarks } from "@/components/namespaces/namespace-marks";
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
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

export function NamespacesList() {
  const { t } = useTranslations();
  const { me, can } = useAccess();
  const [namespaceToShare, setNamespaceToShare] = useState<Namespace | null>(
    null,
  );
  const [sorting, setSorting] = useState<SortingState>([
    {
      id: "created_at",
      desc: true,
    },
  ]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [namespaceToDelete, setNamespaceToDelete] = useState<Namespace | null>(
    null,
  );
  const [isDeleting, setIsDeleting] = useState(false);

  // Get tRPC utils for cache invalidation
  const utils = trpc.useUtils();

  // Use tRPC query for data fetching
  const {
    data: namespacesResponse,
    error,
    isLoading,
  } = trpc.frontend.namespaces.list.useQuery();

  // tRPC mutation for deleting namespace
  const deleteNamespaceMutation = trpc.frontend.namespaces.delete.useMutation({
    onSuccess: (result) => {
      // Check if the operation was actually successful
      if (result.success) {
        // Invalidate and refetch the namespace list
        utils.frontend.namespaces.list.invalidate();
        // Its endpoints went with it
        utils.frontend.endpoints.list.invalidate();
        setDeleteDialogOpen(false);
        setNamespaceToDelete(null);
        toast.success(t("namespaces.namespaceDeletedSuccess"));
      } else {
        // Handle business logic failures
        console.error("Delete failed:", result.message);
        toast.error(t("namespaces.failedToDeleteNamespace"), {
          description: result.message || t("common.unexpectedError"),
        });
      }
    },
    onError: (error) => {
      console.error("Error deleting namespace:", error);
      toast.error(t("namespaces.failedToDeleteNamespace"), {
        description: error.message,
      });
    },
    onSettled: () => {
      setIsDeleting(false);
    },
  });

  const namespaces = namespacesResponse?.success ? namespacesResponse.data : [];

  // Handle delete namespace
  const handleDeleteNamespace = async (namespace: Namespace) => {
    setIsDeleting(true);
    deleteNamespaceMutation.mutate({
      uuid: namespace.uuid,
    });
  };

  const columns: ColumnDef<Namespace>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => (
        <SortableHeader column={column}>{t("namespaces.name")}</SortableHeader>
      ),
      cell: ({ row }) => (
        <div className="flex flex-col items-start gap-1">
          <Link
            href={`/namespaces/${row.original.uuid}`}
            className="font-medium break-words underline-offset-4 hover:underline"
          >
            {row.original.name}
          </Link>
          <NamespaceMarks namespace={row.original} />
        </div>
      ),
    },
    {
      accessorKey: "description",
      meta: { shownFrom: "sm" },
      header: t("common.description"),
      cell: ({ row }) =>
        row.original.description && (
          <p className="line-clamp-3 max-w-prose text-sm text-muted-foreground">
            {row.original.description}
          </p>
        ),
    },
    {
      id: "owner",
      header: t("access:owner.column"),
      cell: ({ row }) => {
        const namespace = row.original;
        return (
          <div className="flex flex-col items-start gap-1">
            <OwnerLabel owner={namespace.owner} currentUserId={me?.userId} />
            {namespace.access?.reason === "share" && (
              <AccessBadge access={namespace.access} />
            )}
            {(namespace.shareCount ?? 0) > 0 &&
              hasAccessLevel(namespace.access, "manage") && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Share2 className="size-3" aria-hidden />
                  {t("access:share.sharedWith", {
                    count: namespace.shareCount ?? 0,
                  })}
                </span>
              )}
          </div>
        );
      },
    },
    {
      accessorKey: "created_at",
      enableGlobalFilter: false,
      meta: { shownFrom: "md" },
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("namespaces.created")}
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
      header: () => <span className="sr-only">{t("common:actions")}</span>,
      cell: ({ row }) => {
        const namespace = row.original;

        const handleDeleteClick = () => {
          setNamespaceToDelete(namespace);
          setDeleteDialogOpen(true);
        };

        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("common:openMenu", { name: namespace.name })}
              >
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <Link
                  href={`/namespaces/${namespace.uuid}`}
                  className="flex items-center cursor-pointer"
                >
                  <Eye className="mr-2 h-4 w-4" />
                  {t("namespaces.viewDetails")}
                </Link>
              </DropdownMenuItem>
              {hasAccessLevel(namespace.access, "manage") &&
                can("resources.share") && (
                  <DropdownMenuItem
                    onClick={() => setNamespaceToShare(namespace)}
                  >
                    <Share2 className="mr-2 h-4 w-4" />
                    {t("access:share.action")}
                  </DropdownMenuItem>
                )}
              {hasAccessLevel(namespace.access, "manage") && (
                <DropdownMenuItem
                  className="text-red-600 focus:text-red-600"
                  onClick={handleDeleteClick}
                >
                  <Trash2 className="mr-2 h-4 w-4 text-destructive" />
                  {t("namespaces.deleteNamespace")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];

  // Table configuration
  const table = useReactTable({
    data: namespaces,
    columns,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    onGlobalFilterChange: (value) => setGlobalFilter(value ?? ""),
    state: {
      sorting,
      globalFilter,
    },
  });

  if (isLoading) {
    return <Skeleton className="h-64 w-full rounded-md" />;
  }

  if (error) {
    return (
      <p
        role="alert"
        className="rounded-md border p-4 text-center text-sm text-destructive"
      >
        {t("namespaces.errorLoadingNamespaces")} {error.message}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {namespaceToShare && (
        <ShareDialog
          resourceType="namespace"
          resourceUuid={namespaceToShare.uuid}
          resourceName={namespaceToShare.name}
          open={Boolean(namespaceToShare)}
          onOpenChange={(open) => !open && setNamespaceToShare(null)}
        />
      )}
      <TableSearch
        label={t("namespaces.searchPlaceholder")}
        value={globalFilter}
        onChange={setGlobalFilter}
      />
      <DataTable
        table={table}
        empty={
          globalFilter ? (
            t("common.noData")
          ) : (
            <>
              <Package className="mx-auto mb-2 size-8" aria-hidden />
              <p>{t("namespaces.noNamespaces")}</p>
              <p className="mt-1 text-sm">
                {t("namespaces.createFirstNamespace")}
              </p>
            </>
          )
        }
      />
      <p className="text-right text-sm text-muted-foreground">
        {t("namespaces.namespacesTotal", {
          count: table.getFilteredRowModel().rows.length,
        })}
      </p>

      {/* Delete confirmation dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("namespaces.deleteNamespaceTitle")}</DialogTitle>
            <DialogDescription>
              {t("namespaces.deleteNamespaceDescription", {
                name: namespaceToDelete?.name || "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDeleteDialogOpen(false);
                setNamespaceToDelete(null);
              }}
              disabled={isDeleting}
            >
              {t("namespaces.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (namespaceToDelete) {
                  handleDeleteNamespace(namespaceToDelete);
                }
              }}
              disabled={isDeleting}
            >
              {isDeleting ? t("namespaces.deleting") : t("namespaces.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
