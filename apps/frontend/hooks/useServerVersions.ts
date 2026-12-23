"use client";

import type { UseTRPCQueryResult } from "@trpc/react-query/shared";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { useTranslations } from "@/hooks/useTranslations";
import {
  isWorking,
  type ServerVersion,
  type ServerVersionDetails,
  shortVersion,
} from "@/lib/server-versions";
import { type RouterError, trpc } from "@/lib/trpc";

const POLL_MS = 1500;

/** The versions of every server the user can see, live while one is updated. */
export function useServerVersions(): UseTRPCQueryResult<
  ServerVersion[],
  RouterError
> {
  return trpc.frontend.mcpUpdates.list.useQuery(undefined, {
    staleTime: 15_000,
    refetchInterval: (query) =>
      query.state.data?.some(isWorking) ? POLL_MS : false,
  });
}

/** The version of one server with its history, live while it is updated. */
export function useServerVersion(
  uuid: string,
): UseTRPCQueryResult<ServerVersionDetails, RouterError> {
  return trpc.frontend.mcpUpdates.get.useQuery(
    { uuid },
    {
      staleTime: 15_000,
      refetchInterval: ({ state }) => {
        if (isWorking(state.data)) return POLL_MS;
        // A server that was just added is being checked
        return state.data?.status === "unchecked" && state.dataUpdateCount < 20
          ? 3000
          : false;
      },
    },
  );
}

/**
 * Tells how updates seen running in `servers` ended, and refreshes what they
 * changed: the arguments of the server, its error status, its tools.
 */
export function useUpdateNotifications(servers: ServerVersion[] | undefined) {
  const { t } = useTranslations();
  const utils = trpc.useUtils();
  const running = useRef(new Set<string>());

  useEffect(() => {
    for (const server of servers ?? []) {
      if (isWorking(server)) {
        running.current.add(server.serverUuid);
        continue;
      }
      if (!running.current.delete(server.serverUuid)) continue;

      void utils.frontend.mcpUpdates.invalidate();
      const { job } = server;
      if (job?.kind !== "update") continue;
      if (job.state === "succeeded") {
        toast.success(
          t("updates:dialog.updated", {
            name: server.serverName,
            version: shortVersion(job.version),
          }),
        );
        void utils.frontend.mcpServers.invalidate();
        void utils.frontend.namespaces.invalidate();
      } else {
        toast.error(t("updates:dialog.updateFailed"), {
          description: server.serverName,
        });
      }
    }
  }, [servers, t, utils]);
}
