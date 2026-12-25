"use client";

import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  McpServerTypeEnum,
  type NamespaceWithServers,
  type ToolStatus,
} from "@repo/zod-types";
import { useMemoizedFn } from "ahooks";
import { RefreshCw, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { hasAccessLevel, useAccess } from "@/hooks/useAccess";
import { useConnection } from "@/hooks/useConnection";
import { useTranslations } from "@/hooks/useTranslations";
import { errorMessage } from "@/lib/error-message";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

import { ToolReviews } from "./tool-reviews";
import { ToolSheet } from "./tool-sheet";
import { ToolsTable } from "./tools-table";

/** The tools of a namespace: those to accept or refuse, then all others. */
export function NamespaceTools({
  namespace,
}: {
  namespace: NamespaceWithServers;
}) {
  const { t } = useTranslations();
  const { can } = useAccess();
  const utils = trpc.useUtils();
  const [openUuid, setOpenUuid] = useState<string>();
  const [asking, setAsking] = useState(false);

  const canEdit = hasAccessLevel(namespace.access, "edit");
  // Asking the servers goes through the inspector; known tools are shown
  // either way
  const canAsk = canEdit || can("inspector.use");
  const { data, isLoading } = trpc.frontend.namespaces.getTools.useQuery({
    namespaceUuid: namespace.uuid,
  });
  const refresh = trpc.frontend.namespaces.refreshTools.useMutation();

  const connection = useConnection({
    mcpServerUuid: namespace.uuid,
    transportType: McpServerTypeEnum.enum.SSE,
    command: "",
    args: "",
    url: `/mcp-proxy/metamcp/${namespace.uuid}/sse`,
    env: {},
    isMetaMCP: true,
    // Editors manage every server; others only see what the namespace serves
    includeInactiveServers: canEdit,
    enabled: canAsk,
  });
  const { connectionStatus, connect, makeRequest } = connection;
  const connected = connectionStatus === "connected";

  /** MetaMCP stores what the servers answer: read it again afterwards. */
  const askServers = useMemoizedFn(async () => {
    setAsking(true);
    try {
      await makeRequest(
        { method: "tools/list", params: {} },
        ListToolsResultSchema,
        { suppressToast: true },
      );
      if (canEdit) await refresh.mutateAsync({ namespaceUuid: namespace.uuid });
    } catch (error) {
      toast.error(t("namespaces:tools.askFailed"), {
        description: errorMessage(error),
      });
    } finally {
      setAsking(false);
      utils.frontend.namespaces.getTools.invalidate({
        namespaceUuid: namespace.uuid,
      });
      utils.frontend.namespaces.get.invalidate({ uuid: namespace.uuid });
      utils.frontend.attention.get.invalidate();
    }
  });

  useEffect(() => {
    if (canAsk && connectionStatus === "disconnected") connect();
  }, [canAsk, connectionStatus, connect]);

  // Also when a server joins the namespace or is enabled
  const servers = namespace.servers
    .filter((server) => server.status === "ACTIVE")
    .map((server) => server.uuid)
    .sort()
    .join();
  useEffect(() => {
    if (connected && servers) void askServers();
  }, [connected, servers, askServers]);

  const setStatus = trpc.frontend.namespaces.updateToolsStatus.useMutation({
    onSuccess: (result) => {
      if (!result.success) {
        toast.error(t("namespaces:tools.statusFailed"), {
          description: result.message,
        });
      }
    },
    onError: (error) =>
      toast.error(t("namespaces:tools.statusFailed"), {
        description: error.message,
      }),
    onSettled: () => {
      utils.frontend.attention.get.invalidate();
      return utils.frontend.namespaces.getTools.invalidate({
        namespaceUuid: namespace.uuid,
      });
    },
  });
  const changeStatus = (toolUuids: string[], status: ToolStatus) =>
    setStatus.mutate({ namespaceUuid: namespace.uuid, toolUuids, status });

  const active = new Set(servers.split(","));
  const tools = (data?.data ?? []).filter((tool) =>
    active.has(tool.serverUuid),
  );
  const waiting = tools.filter((tool) => tool.pendingSince);
  const decided = tools.filter((tool) => !tool.pendingSince);
  const enabled = decided.filter((tool) => tool.status === "ACTIVE").length;
  const openTool = tools.find((tool) => tool.uuid === openUuid);

  const busy = asking || connectionStatus === "connecting";
  const unreachable = connectionStatus.startsWith("error");
  return (
    <section aria-labelledby="namespace-tools" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 id="namespace-tools" className="text-lg font-semibold">
            {t("namespaces:tools.heading")}
          </h2>
          {decided.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {t("namespaces:tools.enabledCount", {
                count: enabled,
                total: decided.length,
              })}
            </p>
          )}
        </div>
        {canAsk && servers && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => (connected ? askServers() : connect())}
          >
            <RefreshCw
              className={cn(busy && "animate-spin motion-reduce:animate-none")}
              aria-hidden
            />
            {t(busy ? "namespaces:tools.asking" : "namespaces:tools.refresh")}
          </Button>
        )}
      </div>

      {unreachable && (
        <p role="alert" className="text-sm text-destructive">
          {t("namespaces:tools.connectionFailed")}
        </p>
      )}

      <ToolReviews
        tools={waiting}
        canEdit={canEdit}
        busy={setStatus.isPending}
        onDecide={changeStatus}
      />

      {isLoading || (tools.length === 0 && busy) ? (
        <Skeleton className="h-64 w-full rounded-md" />
      ) : tools.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          <Wrench className="mx-auto mb-2 size-8" aria-hidden />
          <p>
            {t(
              servers
                ? "namespaces:tools.noTools"
                : "namespaces:tools.noServers",
            )}
          </p>
        </div>
      ) : (
        decided.length > 0 && (
          <ToolsTable
            tools={decided}
            readOnly={namespace.read_only}
            canEdit={canEdit}
            busy={setStatus.isPending}
            onOpen={(tool) => setOpenUuid(tool.uuid)}
            onChangeStatus={changeStatus}
          />
        )
      )}

      <ToolSheet
        tool={openTool}
        namespaceUuid={namespace.uuid}
        canEdit={canEdit}
        // Using a namespace does not give access to its servers' own pages
        canOpenServer={namespace.servers.some(
          (server) => server.uuid === openTool?.serverUuid && server.access,
        )}
        onClose={() => setOpenUuid(undefined)}
      />
    </section>
  );
}
