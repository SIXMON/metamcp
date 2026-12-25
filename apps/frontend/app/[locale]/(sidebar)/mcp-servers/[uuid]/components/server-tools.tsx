"use client";

import {
  type ListToolsResult,
  ListToolsResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { McpServer, Tool } from "@repo/zod-types";
import {
  type ColumnDef,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import { useMemoizedFn } from "ahooks";
import { RefreshCw, Wrench } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import {
  DataTable,
  SortableHeader,
  TableSearch,
} from "@/components/data-table";
import { ShortDate } from "@/components/date-time";
import { ToolDefinition } from "@/components/tool-definition";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import type { useConnection } from "@/hooks/useConnection";
import { useTranslations } from "@/hooks/useTranslations";
import { errorMessage } from "@/lib/error-message";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

/** Every page of the list, whatever the server does with its cursors. */
async function listTools(
  makeRequest: ReturnType<typeof useConnection>["makeRequest"],
) {
  const list = async (cursor?: string): Promise<ListToolsResult> =>
    makeRequest(
      { method: "tools/list", params: cursor ? { cursor } : {} },
      ListToolsResultSchema,
      { suppressToast: true },
    );
  const tools: ListToolsResult["tools"] = [];
  const seen = new Set<string>();
  let page = await list();
  tools.push(...page.tools);
  while (page.nextCursor && !seen.has(page.nextCursor) && seen.size < 100) {
    seen.add(page.nextCursor);
    page = await list(page.nextCursor);
    tools.push(...page.tools);
  }
  return tools;
}

const definitions = (tools: ListToolsResult["tools"]) =>
  tools.map(({ name, description, inputSchema, annotations }) => ({
    name,
    description,
    inputSchema,
    annotations: annotations as Record<string, unknown> | undefined,
  }));

/** The tools MetaMCP knows for a server, asked again through a connection. */
export function ServerTools({
  server,
  connection,
  canEdit,
}: {
  server: McpServer;
  connection: ReturnType<typeof useConnection>;
  canEdit: boolean;
}) {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  const [asking, setAsking] = useState(false);
  const [openUuid, setOpenUuid] = useState<string>();
  const { data, isLoading } = trpc.frontend.tools.getByMcpServerUuid.useQuery({
    mcpServerUuid: server.uuid,
  });
  const sync = trpc.frontend.tools.sync.useMutation();

  const { connectionStatus, connect, makeRequest } = connection;
  const connected = connectionStatus === "connected";
  const askServer = useMemoizedFn(async () => {
    setAsking(true);
    try {
      const listed = await listTools(makeRequest);
      const result = await sync.mutateAsync({
        mcpServerUuid: server.uuid,
        tools: definitions(listed),
      });
      if (!result.success) throw new Error(result.error);
    } catch (error) {
      toast.error(t("mcp-servers:tools.failedToFetchTools"), {
        description: errorMessage(error),
      });
    } finally {
      setAsking(false);
      utils.frontend.tools.getByMcpServerUuid.invalidate({
        mcpServerUuid: server.uuid,
      });
      utils.frontend.namespaces.invalidate();
    }
  });
  useEffect(() => {
    if (connected && canEdit) void askServer();
  }, [connected, canEdit, askServer]);

  const tools: Tool[] = useMemo(() => data?.data ?? [], [data]);
  const openTool = tools.find((tool) => tool.uuid === openUuid);
  const busy = asking || connectionStatus === "connecting";
  const failing =
    server.health?.status === "failing" ||
    server.health?.status === "auth_required";

  return (
    <section aria-labelledby="server-tools" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="server-tools" className="text-lg font-semibold">
          {t("mcp-servers:tools.heading", { count: tools.length })}
        </h2>
        {canEdit && !server.health?.disabled && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => (connected ? askServer() : connect())}
          >
            <RefreshCw
              className={cn(busy && "animate-spin motion-reduce:animate-none")}
              aria-hidden
            />
            {t(
              busy
                ? "mcp-servers:tools.asking"
                : "mcp-servers:tools.refreshTools",
            )}
          </Button>
        )}
      </div>

      {connectionStatus.startsWith("error") && !failing && (
        <p role="alert" className="text-sm text-destructive">
          {t("mcp-servers:tools.connectionFailed")}
        </p>
      )}

      {isLoading || (tools.length === 0 && busy) ? (
        <Skeleton className="h-64 w-full rounded-md" />
      ) : tools.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <Wrench className="mx-auto mb-2 size-8" aria-hidden />
          <p>
            {t(
              failing
                ? "mcp-servers:detail.toolsAfterError"
                : "mcp-servers:tools.noToolsDescription",
            )}
          </p>
        </div>
      ) : (
        <ToolsTable tools={tools} onOpen={setOpenUuid} />
      )}

      <Sheet
        open={!!openTool}
        onOpenChange={(open) => !open && setOpenUuid(undefined)}
      >
        {openTool && (
          <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader className="border-b pr-12">
              <SheetTitle className="font-mono break-all">
                {openTool.name}
              </SheetTitle>
              <SheetDescription>{server.name}</SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-8">
              <ToolDefinition tool={openTool} />
            </div>
          </SheetContent>
        )}
      </Sheet>
    </section>
  );
}

function ToolsTable({
  tools,
  onOpen,
}: {
  tools: Tool[];
  onOpen: (uuid: string) => void;
}) {
  const { t } = useTranslations();
  const [sorting, setSorting] = useState<SortingState>([
    { id: "name", desc: false },
  ]);
  const [search, setSearch] = useState("");
  const columns: ColumnDef<Tool>[] = [
    {
      accessorKey: "name",
      header: ({ column }) => (
        <SortableHeader column={column}>{t("common:name")}</SortableHeader>
      ),
      cell: ({ row: { original: tool } }) => (
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => onOpen(tool.uuid)}
            className="cursor-pointer rounded-sm text-left font-mono text-sm font-medium break-all underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {tool.name}
          </button>
          {tool.description && (
            <p className="line-clamp-2 max-w-prose text-sm text-muted-foreground">
              {tool.description}
            </p>
          )}
        </div>
      ),
    },
    {
      accessorKey: "updated_at",
      enableGlobalFilter: false,
      meta: { shownFrom: "sm" },
      header: ({ column }) => (
        <SortableHeader column={column}>
          {t("mcp-servers:tools.updatedAt")}
        </SortableHeader>
      ),
      cell: ({ row: { original: tool } }) => (
        <ShortDate date={tool.updated_at} className="text-muted-foreground" />
      ),
    },
  ];
  const table = useReactTable({
    data: tools,
    columns,
    getRowId: (tool) => tool.uuid,
    onSortingChange: setSorting,
    onGlobalFilterChange: (value) => setSearch(value ?? ""),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    globalFilterFn: (row, _column, value: string) =>
      `${row.original.name} ${row.original.description ?? ""}`
        .toLowerCase()
        .includes(value.toLowerCase()),
    state: { sorting, globalFilter: search },
  });
  return (
    <>
      <TableSearch
        label={t("mcp-servers:tools.searchTools")}
        value={search}
        onChange={setSearch}
      />
      <DataTable table={table} empty={t("mcp-servers:tools.noToolsMatch")} />
    </>
  );
}
