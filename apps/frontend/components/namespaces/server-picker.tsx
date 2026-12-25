"use client";

import { useId, useState } from "react";

import { TableSearch } from "@/components/data-table";
import { Link } from "@/components/link";
import { HealthChip } from "@/components/mcp-servers/server-health";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

/** Longer lists are searched rather than read. */
const SEARCHABLE_FROM = 8;

/** Picks MCP servers among those the person can use. */
export function ServerPicker({
  value,
  onChange,
  disabled,
  labelledBy,
}: {
  value: string[];
  onChange: (serverUuids: string[]) => void;
  disabled?: boolean;
  labelledBy: string;
}) {
  const { t } = useTranslations();
  const id = useId();
  const [search, setSearch] = useState("");
  const { data, isLoading } = trpc.frontend.mcpServers.list.useQuery();
  const servers = data?.data ?? [];

  if (isLoading) return <Skeleton className="h-32 w-full" />;
  if (servers.length === 0) {
    return (
      <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
        {t("namespaces:noServersYet")}{" "}
        <Link
          href="/mcp-servers"
          className="text-foreground underline underline-offset-4"
        >
          {t("namespaces:addServersFirst")}
        </Link>
      </p>
    );
  }

  const query = search.trim().toLowerCase();
  const found = servers
    .filter(({ name, description }) =>
      `${name}\n${description ?? ""}`.toLowerCase().includes(query),
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="space-y-2">
      {servers.length >= SEARCHABLE_FROM && (
        <TableSearch
          label={t("namespaces:searchServers")}
          value={search}
          onChange={setSearch}
          className="sm:max-w-none"
        />
      )}
      <ul
        aria-labelledby={labelledBy}
        className="max-h-60 divide-y overflow-y-auto rounded-md border"
      >
        {found.map((server) => (
          <li key={server.uuid}>
            <label
              htmlFor={`${id}-${server.uuid}`}
              className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-muted/50 has-data-[state=checked]:bg-muted"
            >
              <Checkbox
                id={`${id}-${server.uuid}`}
                className="mt-0.5"
                checked={value.includes(server.uuid)}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  onChange(
                    checked
                      ? [...value, server.uuid]
                      : value.filter((uuid) => uuid !== server.uuid),
                  )
                }
              />
              <span className="min-w-0 flex-1 text-sm">
                <span className="font-medium break-words">{server.name}</span>
                {server.description && (
                  <span className="line-clamp-2 text-xs text-muted-foreground">
                    {server.description}
                  </span>
                )}
              </span>
              {server.health &&
                server.health.status !== "working" &&
                server.health.status !== "untested" && (
                  <HealthChip status={server.health.status} />
                )}
            </label>
          </li>
        ))}
        {found.length === 0 && (
          <li className="p-4 text-center text-sm text-muted-foreground">
            {t("namespaces:noServersFound")}
          </li>
        )}
      </ul>
    </div>
  );
}
