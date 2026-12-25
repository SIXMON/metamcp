"use client";

import type { NamespaceServer } from "@repo/zod-types";
import {
  type ColumnDef,
  getCoreRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import { useState } from "react";
import { toast } from "sonner";

import { DataTable, SortableHeader } from "@/components/data-table";
import { Link } from "@/components/link";
import {
  HEALTH_ORDER,
  HealthChip,
} from "@/components/mcp-servers/server-health";
import { Switch } from "@/components/ui/switch";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

/** The servers a namespace gathers, which it can leave out for a while. */
export function NamespaceServersTable({
  servers,
  namespaceUuid,
  canEdit,
}: {
  servers: NamespaceServer[];
  namespaceUuid: string;
  canEdit: boolean;
}) {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  const [sorting, setSorting] = useState<SortingState>([
    { id: "name", desc: false },
  ]);

  const failed = (message?: string) =>
    toast.error(t("namespaces:serversTable.failedToUpdateServerStatus"), {
      description: message || t("common:unexpectedError"),
    });
  const setStatus = trpc.frontend.namespaces.updateServerStatus.useMutation({
    onSuccess: (result) => {
      if (!result.success) failed(result.message);
    },
    onError: (error) => failed(error.message),
    onSettled: () =>
      utils.frontend.namespaces.get.invalidate({ uuid: namespaceUuid }),
  });

  const columns: ColumnDef<NamespaceServer>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => (
        <SortableHeader column={column}>{t("common:name")}</SortableHeader>
      ),
      // Using a namespace does not give access to its servers' own pages
      cell: ({ row: { original: server } }) =>
        server.access ? (
          <Link
            href={`/mcp-servers/${server.uuid}`}
            className="font-medium break-words underline-offset-4 hover:underline"
          >
            {server.name}
          </Link>
        ) : (
          <span className="font-medium break-words">{server.name}</span>
        ),
    },
    {
      id: "health",
      accessorFn: (server) =>
        HEALTH_ORDER.indexOf(server.health?.status ?? "untested"),
      header: ({ column }) => (
        <SortableHeader column={column}>{t("common:status")}</SortableHeader>
      ),
      cell: ({ row: { original: server } }) => (
        <HealthChip status={server.health?.status ?? "untested"} />
      ),
    },
    {
      accessorKey: "description",
      enableSorting: false,
      meta: { shownFrom: "md" },
      header: t("common:description"),
      cell: ({ row: { original: server } }) => (
        <p className="line-clamp-2 max-w-prose text-sm text-muted-foreground">
          {server.description}
        </p>
      ),
    },
    {
      accessorKey: "status",
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("namespaces:tools.enabled")}
        </SortableHeader>
      ),
      cell: ({ row: { original: server } }) => {
        const changing =
          setStatus.isPending && setStatus.variables.serverUuid === server.uuid;
        return (
          <Switch
            // What was asked for, until the namespace is read again
            checked={
              (changing ? setStatus.variables.status : server.status) ===
              "ACTIVE"
            }
            disabled={!canEdit || setStatus.isPending}
            aria-label={t("namespaces:serversTable.toggleStatus", {
              name: server.name,
            })}
            onCheckedChange={(on) =>
              setStatus.mutate({
                namespaceUuid,
                serverUuid: server.uuid,
                status: on ? "ACTIVE" : "INACTIVE",
              })
            }
          />
        );
      },
    },
  ];

  const table = useReactTable({
    data: servers,
    columns,
    getRowId: (server) => server.uuid,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    state: { sorting },
  });

  return (
    <DataTable
      table={table}
      empty={t("namespaces:serversTable.noServersDescription")}
    />
  );
}
