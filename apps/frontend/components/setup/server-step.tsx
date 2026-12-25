"use client";

import {
  type CreateServerFormData,
  type McpServer,
  McpServerTypeEnum,
} from "@repo/zod-types";
import { Plus, Wand2 } from "lucide-react";
import { useState } from "react";

import { Link } from "@/components/link";
import { CreateServerForm } from "@/components/mcp-servers/create-server-form";
import { HealthChip } from "@/components/mcp-servers/server-health";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

/** Needs no account and no settings: enough to see tools work. */
const EXAMPLE: Partial<CreateServerFormData> = {
  name: "time",
  type: McpServerTypeEnum.enum.STDIO,
  command: "uvx",
  args: "mcp-server-time",
};

/** Picks a server already there, or adds one. */
export function ServerStep({
  onChosen,
}: {
  onChosen: (server: McpServer) => void;
}) {
  const { t } = useTranslations();
  const { can } = useAccess();
  const { data, isPending } = trpc.frontend.mcpServers.list.useQuery();
  const [adding, setAdding] = useState(false);
  const [example, setExample] = useState(false);
  const canAdd = can("mcp_servers.create");

  if (isPending) return <Skeleton className="h-64" />;
  const servers = data?.data ?? [];

  if (servers.length > 0 && !adding) {
    return (
      <div className="space-y-4">
        <p className="max-w-prose text-muted-foreground">
          {t("home:wizard.pickServer")}
        </p>
        <ul className="divide-y rounded-lg border">
          {servers.map((server) => (
            <li key={server.uuid}>
              <button
                type="button"
                onClick={() => onChosen(server)}
                className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span className="min-w-0 flex-1 font-medium break-words">
                  {server.name}
                </span>
                {server.health && <HealthChip status={server.health.status} />}
              </button>
            </li>
          ))}
        </ul>
        {canAdd && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {t("home:wizard.addAnother")}
          </Button>
        )}
      </div>
    );
  }

  if (!canAdd) {
    return (
      <p className="max-w-prose text-muted-foreground">
        {t("home:setup.nothing")}
      </p>
    );
  }
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className="max-w-prose text-muted-foreground">
          {t("mcp-servers:addServerDescription")}{" "}
          <Link
            href="/search"
            className="text-foreground underline underline-offset-4"
          >
            {t("home:wizard.catalogue")}
          </Link>
        </p>
        {can("mcp_servers.create_stdio") && !example && (
          <Button variant="outline" onClick={() => setExample(true)}>
            <Wand2 aria-hidden />
            {t("home:wizard.example")}
          </Button>
        )}
        {example && (
          <p role="status" className="max-w-prose text-sm">
            {t("home:wizard.exampleHelp")}
          </p>
        )}
      </div>
      <CreateServerForm
        key={String(example)}
        defaults={example ? EXAMPLE : undefined}
        submitLabel={t("home:wizard.addAndTest")}
        onCreated={onChosen}
        onCancel={servers.length > 0 ? () => setAdding(false) : undefined}
      />
    </div>
  );
}
