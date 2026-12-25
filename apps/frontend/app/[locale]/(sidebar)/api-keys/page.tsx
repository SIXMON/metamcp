"use client";

import {
  type ColumnDef,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import {
  Building2,
  CircleCheck,
  CircleOff,
  Hourglass,
  Key,
  KeyRound,
  Pencil,
  Plus,
  Trash2,
  User,
  Waypoints,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ApiKeyDialog } from "@/components/api-keys/api-key-dialog";
import {
  DataTable,
  SortableHeader,
  TableSearch,
} from "@/components/data-table";
import { RelativeTime, ShortDate } from "@/components/date-time";
import { PageHeader } from "@/components/page-header";
import { StatusChip } from "@/components/status-chip";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { expiryState } from "@/lib/expiry";
import { type ApiKeyRow, trpc } from "@/lib/trpc";

export default function ApiKeysPage() {
  const { t } = useTranslations();
  const { can } = useAccess();
  const utils = trpc.useUtils();
  const [creating, setCreating] = useState(false);
  const [toEdit, setToEdit] = useState<ApiKeyRow>();
  const [toDelete, setToDelete] = useState<ApiKeyRow>();
  const { data, isLoading, error } = trpc.frontend.apiKeys.list.useQuery();

  const deleteFailed = (message?: string) =>
    toast.error(t("api-keys:deleteError"), { description: message });
  const remove = trpc.frontend.apiKeys.delete.useMutation({
    onSuccess: (result) => {
      if (!result.success) return deleteFailed(result.message);
      toast.success(t("api-keys:apiKeyDeleted"));
      utils.frontend.apiKeys.list.invalidate();
      utils.frontend.attention.get.invalidate();
      setToDelete(undefined);
    },
    onError: (failure) => deleteFailed(failure.message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Key}
        title={t("api-keys:title")}
        description={t("api-keys:description")}
      >
        {can("api_keys.create") && (
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden />
            {t("api-keys:createApiKey")}
          </Button>
        )}
      </PageHeader>

      {isLoading ? (
        <Skeleton className="h-64 w-full rounded-md" />
      ) : error ? (
        <p
          role="alert"
          className="rounded-md border p-4 text-center text-sm text-destructive"
        >
          {error.message}
        </p>
      ) : (
        <ApiKeysTable
          apiKeys={data?.apiKeys ?? []}
          onEdit={setToEdit}
          onDelete={setToDelete}
        />
      )}

      <ApiKeyDialog open={creating} onOpenChange={setCreating} />
      <ApiKeyDialog
        key={toEdit?.uuid}
        apiKey={toEdit}
        open={!!toEdit}
        onOpenChange={(open) => !open && setToEdit(undefined)}
      />
      <AlertDialog
        open={!!toDelete}
        onOpenChange={(open) => !open && setToDelete(undefined)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("api-keys:confirmDelete")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("api-keys:deleteConfirmation", { name: toDelete?.name ?? "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              // Stays open until the key is gone
              onClick={(event) => {
                event.preventDefault();
                if (toDelete) remove.mutate({ uuid: toDelete.uuid });
              }}
              disabled={remove.isPending}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {t(remove.isPending ? "common:deleting" : "common:delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ApiKeysTable({
  apiKeys,
  onEdit,
  onDelete,
}: {
  apiKeys: ApiKeyRow[];
  onEdit: (apiKey: ApiKeyRow) => void;
  onDelete: (apiKey: ApiKeyRow) => void;
}) {
  const { t } = useTranslations();
  const [sorting, setSorting] = useState<SortingState>([
    { id: "created_at", desc: true },
  ]);
  const [search, setSearch] = useState("");

  const columns: ColumnDef<ApiKeyRow>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => (
        <SortableHeader column={column}>{t("common:name")}</SortableHeader>
      ),
      cell: ({ row: { original: apiKey } }) => (
        <div className="space-y-1.5">
          <p className="font-medium break-words">{apiKey.name}</p>
          <code
            className="block font-mono text-xs break-all text-muted-foreground"
            title={t("api-keys:previewHint")}
          >
            {apiKey.key_preview}
          </code>
          <Scope apiKey={apiKey} />
        </div>
      ),
    },
    {
      id: "status",
      accessorFn: (apiKey) => apiKey.is_active,
      enableGlobalFilter: false,
      header: t("common:status"),
      cell: ({ row: { original: apiKey } }) => <KeyStatus apiKey={apiKey} />,
    },
    {
      accessorKey: "last_used_at",
      enableGlobalFilter: false,
      sortUndefined: "last",
      meta: { shownFrom: "sm" },
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("api-keys:lastUsed")}
        </SortableHeader>
      ),
      cell: ({ row: { original: apiKey } }) =>
        apiKey.last_used_at ? (
          <RelativeTime date={apiKey.last_used_at} />
        ) : (
          <span className="text-muted-foreground">{t("api-keys:never")}</span>
        ),
    },
    {
      accessorKey: "expires_at",
      enableGlobalFilter: false,
      meta: { shownFrom: "md" },
      header: ({ column }) => (
        <SortableHeader column={column}>{t("api-keys:expires")}</SortableHeader>
      ),
      cell: ({ row: { original: apiKey } }) =>
        apiKey.expires_at ? (
          <ShortDate date={apiKey.expires_at} />
        ) : (
          <span className="text-muted-foreground">{t("api-keys:never")}</span>
        ),
    },
    {
      id: "owner",
      meta: { shownFrom: "lg" },
      header: t("access:owner.column"),
      cell: ({ row: { original: apiKey } }) => {
        const Icon = apiKey.user_id === null ? Building2 : User;
        return (
          <span className="inline-flex items-center gap-1.5">
            <Icon className="size-4 text-muted-foreground" aria-hidden />
            {t(
              apiKey.user_id === null
                ? "api-keys:ownerOrganization"
                : "api-keys:ownerPersonal",
            )}
          </span>
        );
      },
    },
    {
      accessorKey: "created_at",
      enableGlobalFilter: false,
      meta: { shownFrom: "lg" },
      header: ({ column }) => (
        <SortableHeader column={column}>{t("common:created")}</SortableHeader>
      ),
      cell: ({ row: { original: apiKey } }) => (
        <ShortDate date={apiKey.created_at} className="text-muted-foreground" />
      ),
    },
    {
      id: "actions",
      header: () => <span className="sr-only">{t("common:actions")}</span>,
      cell: ({ row: { original: apiKey } }) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("api-keys:editNamed", { name: apiKey.name })}
            onClick={() => onEdit(apiKey)}
          >
            <Pencil aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("api-keys:deleteNamed", { name: apiKey.name })}
            onClick={() => onDelete(apiKey)}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ),
    },
  ];
  const table = useReactTable({
    data: apiKeys,
    columns,
    getRowId: (apiKey) => apiKey.uuid,
    onSortingChange: setSorting,
    onGlobalFilterChange: (value) => setSearch(value ?? ""),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    state: { sorting, globalFilter: search },
  });

  return (
    <div className="space-y-4">
      <TableSearch
        label={t("api-keys:search")}
        value={search}
        onChange={setSearch}
      />
      <DataTable
        table={table}
        empty={
          search ? (
            t("api-keys:noResults")
          ) : (
            <>
              <Key className="mx-auto mb-2 size-8" aria-hidden />
              <p>{t("api-keys:noApiKeys")}</p>
              <p className="mt-1 text-sm">{t("api-keys:createFirstApiKey")}</p>
            </>
          )
        }
      />
    </div>
  );
}

function KeyStatus({ apiKey }: { apiKey: ApiKeyRow }) {
  const { t } = useTranslations();
  const expiry = expiryState(apiKey.expires_at);
  if (expiry === "expired") {
    return (
      <StatusChip tone="danger" icon={Hourglass}>
        {t("api-keys:status.expired")}
      </StatusChip>
    );
  }
  if (!apiKey.is_active) {
    return (
      <StatusChip tone="quiet" icon={CircleOff}>
        {t("common:inactive")}
      </StatusChip>
    );
  }
  if (expiry === "soon") {
    return (
      <StatusChip tone="review" icon={Hourglass}>
        {t("api-keys:status.soon")}
      </StatusChip>
    );
  }
  return (
    <StatusChip tone="good" icon={CircleCheck}>
      {t("common:active")}
    </StatusChip>
  );
}

/** Everything, or the endpoints a key is limited to. */
function Scope({ apiKey }: { apiKey: ApiKeyRow }) {
  const { t } = useTranslations();
  const { endpoints } = apiKey;
  if (apiKey.scope === "user") {
    return (
      <StatusChip tone="quiet" icon={KeyRound}>
        {t("api-keys:scopeAll")}
      </StatusChip>
    );
  }
  if (endpoints.length === 0) {
    return (
      <StatusChip tone="review" icon={Waypoints}>
        {t("api-keys:scopeNoEndpoint")}
      </StatusChip>
    );
  }
  const shown = endpoints.slice(0, 3).map((endpoint) => endpoint.name);
  return (
    <p className="flex items-start gap-1.5 text-xs">
      <Waypoints
        className="mt-px size-3.5 shrink-0 text-muted-foreground"
        aria-hidden
      />
      <span className="break-words">
        {shown.join(", ")}
        {endpoints.length > shown.length &&
          ` ${t("api-keys:andMore", { count: endpoints.length - shown.length })}`}
      </span>
    </p>
  );
}
