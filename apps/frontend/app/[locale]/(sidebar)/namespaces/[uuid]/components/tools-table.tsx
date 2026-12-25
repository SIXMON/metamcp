"use client";

import type { NamespaceTool, ToolStatus } from "@repo/zod-types";
import {
  type ColumnDef,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  type RowSelectionState,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import { EyeOff, PenLine } from "lucide-react";
import { useMemo, useState } from "react";

import {
  DataTable,
  SortableHeader,
  TableSearch,
} from "@/components/data-table";
import { RelativeTime } from "@/components/date-time";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useTranslations } from "@/hooks/useTranslations";
import { isCustomized, readsOnly } from "@/lib/namespace-tools";

const ANY = "any";

/** The tools of a namespace, one by one or several at once. */
export function ToolsTable({
  tools,
  readOnly,
  canEdit,
  busy,
  onOpen,
  onChangeStatus,
}: {
  tools: NamespaceTool[];
  /** The namespace only exposes the tools that read */
  readOnly: boolean;
  canEdit: boolean;
  busy: boolean;
  onOpen: (tool: NamespaceTool) => void;
  onChangeStatus: (toolUuids: string[], status: ToolStatus) => void;
}) {
  const { t } = useTranslations();
  const [search, setSearch] = useState("");
  const [serverUuid, setServerUuid] = useState(ANY);
  const [status, setStatus] = useState<string>(ANY);
  const [sorting, setSorting] = useState<SortingState>([
    { id: "name", desc: false },
  ]);
  const [selection, setSelection] = useState<RowSelectionState>({});

  const servers = useMemo(
    () =>
      [
        ...new Map(
          tools.map((tool) => [tool.serverUuid, tool.serverName]),
        ).entries(),
      ].sort(([, a], [, b]) => a.localeCompare(b)),
    [tools],
  );
  const data = useMemo(() => {
    const query = search.trim().toLowerCase();
    return tools.filter(
      (tool) =>
        (serverUuid === ANY || tool.serverUuid === serverUuid) &&
        (status === ANY || tool.status === status) &&
        [
          tool.name,
          tool.overrideName,
          tool.title,
          tool.overrideTitle,
          tool.overrideDescription ?? tool.description,
          tool.serverName,
        ].some((text) => text?.toLowerCase().includes(query)),
    );
  }, [tools, search, serverUuid, status]);

  const columns: ColumnDef<NamespaceTool>[] = [
    {
      accessorKey: "name",
      accessorFn: (tool) => tool.overrideName || tool.name,
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("namespaces:tools.tool")}
        </SortableHeader>
      ),
      cell: ({ row: { original: tool } }) => (
        <div className="flex flex-col items-start gap-1">
          <button
            type="button"
            onClick={() => onOpen(tool)}
            className="cursor-pointer rounded-sm text-left font-mono text-sm font-medium break-all underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {tool.overrideName || tool.name}
          </button>
          {tool.overrideName && (
            <span className="text-xs break-all text-muted-foreground">
              {t("namespaces:tools.originalName", { name: tool.name })}
            </span>
          )}
          {isCustomized(tool) && (
            <StatusChip tone="quiet" icon={PenLine}>
              {t("namespaces:tools.customized")}
            </StatusChip>
          )}
          {readOnly && tool.status === "ACTIVE" && !readsOnly(tool) && (
            <StatusChip
              tone="review"
              icon={EyeOff}
              hint={t("namespaces:tools.notReadOnlyHelp")}
            >
              {t("namespaces:tools.notReadOnly")}
            </StatusChip>
          )}
        </div>
      ),
    },
    {
      accessorKey: "serverName",
      meta: { shownFrom: "sm" },
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("namespaces:tools.server")}
        </SortableHeader>
      ),
      cell: ({ row: { original: tool } }) => tool.serverName,
    },
    {
      accessorKey: "description",
      enableSorting: false,
      meta: { shownFrom: "md" },
      header: t("common:description"),
      cell: ({ row: { original: tool } }) => (
        <p className="line-clamp-2 max-w-prose text-sm break-words text-muted-foreground">
          {tool.overrideDescription ??
            (tool.description || t("namespaces:tools.noDescription"))}
        </p>
      ),
    },
    {
      accessorKey: "updated_at",
      meta: { shownFrom: "lg" },
      header: ({ column }) => (
        <SortableHeader column={column}>{t("common:updated")}</SortableHeader>
      ),
      cell: ({ row: { original: tool } }) => (
        <RelativeTime
          date={tool.updated_at}
          className="text-sm text-muted-foreground"
        />
      ),
    },
    {
      accessorKey: "status",
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("namespaces:tools.enabled")}
        </SortableHeader>
      ),
      cell: ({ row: { original: tool } }) => (
        <Switch
          checked={tool.status === "ACTIVE"}
          disabled={!canEdit || busy}
          aria-label={t("namespaces:tools.toggle", { name: tool.name })}
          onCheckedChange={(on) =>
            onChangeStatus([tool.uuid], on ? "ACTIVE" : "INACTIVE")
          }
        />
      ),
    },
  ];
  if (canEdit) {
    columns.unshift({
      id: "select",
      meta: { className: "w-0 pr-0" },
      header: ({ table }) => (
        <Checkbox
          aria-label={t("namespaces:tools.selectAll")}
          checked={
            table.getIsAllRowsSelected() ||
            (table.getIsSomeRowsSelected() && "indeterminate")
          }
          onCheckedChange={(checked) => table.toggleAllRowsSelected(!!checked)}
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          aria-label={t("namespaces:tools.select", { name: row.original.name })}
          checked={row.getIsSelected()}
          onCheckedChange={(checked) => row.toggleSelected(!!checked)}
        />
      ),
    });
  }

  const table = useReactTable({
    data,
    columns,
    getRowId: (tool) => tool.uuid,
    onSortingChange: setSorting,
    onRowSelectionChange: setSelection,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    state: { sorting, rowSelection: selection },
  });
  // Only what is on screen: a tool left out by a filter is not acted upon
  const selected = table.getSelectedRowModel().rows.map(({ id }) => id);
  const change = (next: ToolStatus) => {
    onChangeStatus(selected, next);
    setSelection({});
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <TableSearch
          label={t("namespaces:tools.search")}
          value={search}
          onChange={setSearch}
        />
        {servers.length > 1 && (
          <Select value={serverUuid} onValueChange={setServerUuid}>
            <SelectTrigger
              aria-label={t("namespaces:tools.server")}
              className="max-w-full sm:max-w-56"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>
                {t("namespaces:tools.allServers")}
              </SelectItem>
              {servers.map(([uuid, name]) => (
                <SelectItem key={uuid} value={uuid}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger aria-label={t("common:status")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>
              {t("namespaces:tools.allStatuses")}
            </SelectItem>
            <SelectItem value="ACTIVE">
              {t("namespaces:tools.enabledOnly")}
            </SelectItem>
            <SelectItem value="INACTIVE">
              {t("namespaces:tools.disabledOnly")}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
          <span className="mr-2 font-medium" role="status">
            {t("namespaces:tools.selected", { count: selected.length })}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => change("ACTIVE")}
          >
            {t("namespaces:tools.enable")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => change("INACTIVE")}
          >
            {t("namespaces:tools.disable")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelection({})}>
            {t("namespaces:tools.clearSelection")}
          </Button>
        </div>
      )}

      <DataTable table={table} empty={t("namespaces:tools.noMatch")} />
    </div>
  );
}
