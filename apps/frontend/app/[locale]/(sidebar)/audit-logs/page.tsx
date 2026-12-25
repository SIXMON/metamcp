"use client";

import type { ListMcpRequestAuditLogsRequest } from "@repo/zod-types";
import { keepPreviousData } from "@tanstack/react-query";
import {
  type ColumnDef,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  History,
  RefreshCw,
  X,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslations } from "@/hooks/useTranslations";
import {
  AUDIT_PERIODS,
  type AuditPeriod,
  auditRange,
} from "@/lib/audit-period";
import { type RouterOutputs, trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 25;
/** A select has no empty value. */
const ALL = "all";

type Call =
  RouterOutputs["frontend"]["mcpRequestAuditLogs"]["list"]["logs"][number];
type Filters = Pick<
  ListMcpRequestAuditLogsRequest,
  "apiKeyUuid" | "namespaceUuid" | "mcpServerUuid" | "toolName" | "status"
>;

export default function AuditLogsPage() {
  const { t } = useTranslations();
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState<Filters>({});
  const [period, setPeriod] = useState<AuditPeriod>("all");
  const [days, setDays] = useState({ from: "", to: "" });
  // Fixed when it is chosen: "the last 24 hours" must not start a new query
  // at every render
  const [range, setRange] = useState(() => auditRange("all", days));
  const [openUuid, setOpenUuid] = useState<string>();

  const { data, error, isLoading, isFetching, refetch } =
    trpc.frontend.mcpRequestAuditLogs.list.useQuery(
      { ...filters, ...range, limit: PAGE_SIZE, offset: page * PAGE_SIZE },
      { placeholderData: keepPreviousData },
    );
  const choices = data?.filters;
  const total = data?.totalCount ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const openCall = data?.logs.find((call) => call.uuid === openUuid);

  const change = (next: Filters) => {
    setFilters((current) => ({ ...current, ...next }));
    setPage(0);
  };
  const changePeriod = (next: AuditPeriod, nextDays = days) => {
    setPeriod(next);
    setDays(nextDays);
    setRange(auditRange(next, nextDays));
    setPage(0);
  };
  const filtered = period !== "all" || Object.values(filters).some(Boolean);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={History}
        title={t("audit-logs:title")}
        description={t("audit-logs:subtitle")}
      >
        <Button
          variant="outline"
          onClick={() => {
            setRange(auditRange(period, days));
            void refetch();
          }}
          disabled={isFetching}
        >
          <RefreshCw
            className={cn(
              isFetching && "animate-spin motion-reduce:animate-none",
            )}
            aria-hidden
          />
          {t("common:refresh")}
        </Button>
      </PageHeader>

      <div
        role="group"
        aria-label={t("audit-logs:filters")}
        className="flex flex-wrap items-end gap-3"
      >
        <Choice
          label={t("audit-logs:period.label")}
          value={period}
          onChange={(value) => changePeriod(value as AuditPeriod)}
        >
          {AUDIT_PERIODS.map((name) => (
            <SelectItem key={name} value={name}>
              {t(`audit-logs:period.${name}`)}
            </SelectItem>
          ))}
        </Choice>
        {period === "days" && (
          <>
            <Day
              label={t("audit-logs:period.from")}
              value={days.from}
              max={days.to}
              onChange={(from) => changePeriod("days", { ...days, from })}
            />
            <Day
              label={t("audit-logs:period.to")}
              value={days.to}
              min={days.from}
              onChange={(to) => changePeriod("days", { ...days, to })}
            />
          </>
        )}
        <Choice
          label={t("audit-logs:mcpServer")}
          all={t("audit-logs:allServers")}
          value={filters.mcpServerUuid}
          onChange={(mcpServerUuid) =>
            // The tool may not be one of that server
            change({ mcpServerUuid, toolName: undefined })
          }
        >
          {named(choices?.servers).map(({ uuid, name, count }) => (
            <Counted key={uuid} value={uuid} name={name} count={count} />
          ))}
        </Choice>
        <Choice
          label={t("audit-logs:tool")}
          all={t("audit-logs:allTools")}
          value={filters.toolName}
          onChange={(toolName) => change({ toolName })}
        >
          {choices?.tools.map(({ name, count }) => (
            <Counted key={name} value={name} name={name} count={count} />
          ))}
        </Choice>
        <Choice
          label={t("audit-logs:namespace")}
          all={t("audit-logs:allNamespaces")}
          value={filters.namespaceUuid}
          onChange={(namespaceUuid) => change({ namespaceUuid })}
        >
          {named(choices?.namespaces).map(({ uuid, name, count }) => (
            <Counted key={uuid} value={uuid} name={name} count={count} />
          ))}
        </Choice>
        <Choice
          label={t("audit-logs:apiKey")}
          all={t("audit-logs:allApiKeys")}
          value={filters.apiKeyUuid}
          onChange={(apiKeyUuid) => change({ apiKeyUuid })}
        >
          {named(choices?.apiKeys).map(({ uuid, name, count }) => (
            <Counted key={uuid} value={uuid} name={name} count={count} />
          ))}
        </Choice>
        <Choice
          label={t("common:status")}
          all={t("audit-logs:allStatuses")}
          value={filters.status}
          onChange={(status) => change({ status: status as Filters["status"] })}
        >
          {choices?.statuses.map(({ status, count }) => (
            <Counted
              key={status}
              value={status}
              name={t(
                status === "SUCCESS"
                  ? "audit-logs:success"
                  : "audit-logs:failed",
              )}
              count={count}
            />
          ))}
        </Choice>
        {filtered && (
          <Button
            variant="ghost"
            onClick={() => {
              setFilters({});
              changePeriod("all", { from: "", to: "" });
            }}
          >
            <X aria-hidden />
            {t("audit-logs:clearFilters")}
          </Button>
        )}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-md border p-4 text-center text-sm text-destructive"
        >
          {t("audit-logs:refreshError")}
        </p>
      ) : isLoading ? (
        <Skeleton className="h-96 w-full rounded-md" />
      ) : (
        <CallsTable
          calls={data?.logs ?? []}
          filtered={filtered}
          onOpen={setOpenUuid}
        />
      )}

      {total > 0 && (
        <nav
          aria-label={t("audit-logs:pages")}
          className="flex flex-wrap items-center justify-between gap-3 text-sm"
        >
          <p className="text-muted-foreground tabular-nums" aria-live="polite">
            {t("audit-logs:pageRange", {
              start: page * PAGE_SIZE + 1,
              end: Math.min(total, (page + 1) * PAGE_SIZE),
              total,
            })}
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setPage(page - 1)}
              disabled={page === 0}
            >
              <ChevronLeft aria-hidden />
              {t("audit-logs:previousPage")}
            </Button>
            <Button
              variant="outline"
              onClick={() => setPage(page + 1)}
              disabled={page + 1 >= pages}
            >
              {t("audit-logs:nextPage")}
              <ChevronRight aria-hidden />
            </Button>
          </div>
        </nav>
      )}

      <Sheet
        open={!!openCall}
        onOpenChange={(open) => !open && setOpenUuid(undefined)}
      >
        {openCall && <CallSheet call={openCall} />}
      </Sheet>
    </div>
  );
}

/** Those still there: what was deleted has no name to choose it by. */
const named = (
  choices: { uuid: string | null; name: string | null; count: number }[] = [],
) =>
  choices.flatMap(({ uuid, name, count }) =>
    uuid ? [{ uuid, name: name ?? uuid, count }] : [],
  );

function Choice({
  label,
  all,
  value,
  onChange,
  children,
}: {
  label: string;
  /** What not choosing is called; without it, a value is always chosen */
  all?: string;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="min-w-40 flex-1 space-y-1.5 sm:max-w-56">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Select
        value={value ?? ALL}
        onValueChange={(next) =>
          onChange(all && next === ALL ? undefined : next)
        }
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {all && <SelectItem value={ALL}>{all}</SelectItem>}
          {children}
        </SelectContent>
      </Select>
    </div>
  );
}

function Counted({
  value,
  name,
  count,
}: {
  value: string;
  name: string;
  count: number;
}) {
  const { locale } = useTranslations();
  return (
    <SelectItem value={value}>
      {name}{" "}
      <span className="text-muted-foreground tabular-nums">
        {count.toLocaleString(locale)}
      </span>
    </SelectItem>
  );
}

function Day({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        type="date"
        value={value}
        min={min || undefined}
        max={max || undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function CallStatus({ call }: { call: Call }) {
  const { t } = useTranslations();
  return call.status === "SUCCESS" ? (
    <StatusChip tone="good" icon={CircleCheck}>
      {t("audit-logs:success")}
    </StatusChip>
  ) : (
    <StatusChip tone="danger" icon={CircleAlert}>
      {t("audit-logs:failed")}
    </StatusChip>
  );
}

function useCaller() {
  const { t } = useTranslations();
  return (call: Call): string =>
    call.api_key_name ??
    (call.auth_method === "oauth"
      ? "OAuth"
      : call.auth_method === "none"
        ? t("audit-logs:anonymous")
        : t("audit-logs:deletedKey"));
}

function CallsTable({
  calls,
  filtered,
  onOpen,
}: {
  calls: Call[];
  filtered: boolean;
  onOpen: (uuid: string) => void;
}) {
  const { t, locale } = useTranslations();
  const callerOf = useCaller();
  const columns: ColumnDef<Call>[] = [
    {
      id: "tool",
      header: t("audit-logs:tool"),
      cell: ({ row: { original: call } }) => (
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => onOpen(call.uuid)}
            className="cursor-pointer rounded-sm text-left font-mono text-sm font-medium break-all underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {call.tool_name}
          </button>
          {call.error_message && (
            <p className="line-clamp-2 max-w-prose text-sm break-words text-muted-foreground">
              {call.error_message}
            </p>
          )}
        </div>
      ),
    },
    {
      id: "status",
      header: t("common:status"),
      cell: ({ row }) => <CallStatus call={row.original} />,
    },
    {
      id: "date",
      header: t("audit-logs:timestamp"),
      cell: ({ row: { original: call } }) => (
        <time
          dateTime={new Date(call.created_at).toISOString()}
          className="tabular-nums"
        >
          {new Date(call.created_at).toLocaleString(locale, {
            dateStyle: "short",
            timeStyle: "medium",
          })}
        </time>
      ),
    },
    {
      id: "server",
      meta: { shownFrom: "md" },
      header: t("audit-logs:mcpServer"),
      cell: ({ row }) => row.original.mcp_server_name ?? "–",
    },
    {
      id: "endpoint",
      meta: { shownFrom: "lg" },
      header: t("audit-logs:endpoint"),
      cell: ({ row }) => row.original.endpoint_name,
    },
    {
      id: "caller",
      meta: { shownFrom: "md" },
      header: t("audit-logs:caller"),
      cell: ({ row }) => callerOf(row.original),
    },
    {
      id: "duration",
      meta: { shownFrom: "sm", className: "text-right tabular-nums" },
      header: t("audit-logs:duration"),
      cell: ({ row }) =>
        `${row.original.duration_ms.toLocaleString(locale)} ms`,
    },
  ];
  const table = useReactTable({
    data: calls,
    columns,
    getRowId: (call) => call.uuid,
    getCoreRowModel: getCoreRowModel(),
  });
  return (
    <DataTable
      table={table}
      empty={
        <>
          <History className="mx-auto mb-2 size-8" aria-hidden />
          <p>{t(filtered ? "audit-logs:noMatch" : "audit-logs:empty")}</p>
        </>
      }
    />
  );
}

function CallSheet({ call }: { call: Call }) {
  const { t, locale } = useTranslations();
  const callerOf = useCaller();
  const facts: [label: string, value: ReactNode][] = [
    [
      t("audit-logs:timestamp"),
      new Date(call.created_at).toLocaleString(locale, {
        dateStyle: "long",
        timeStyle: "medium",
      }),
    ],
    [t("audit-logs:duration"), `${call.duration_ms.toLocaleString(locale)} ms`],
    [t("audit-logs:mcpServer"), call.mcp_server_name ?? "–"],
    [t("audit-logs:namespace"), call.namespace_name ?? "–"],
    [t("audit-logs:endpoint"), call.endpoint_name],
    [t("audit-logs:caller"), callerOf(call)],
    [
      t("audit-logs:session"),
      <code key="session" className="font-mono text-xs break-all">
        {call.session_id}
      </code>,
    ],
  ];
  return (
    <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
      <SheetHeader className="border-b pr-12">
        <SheetTitle className="font-mono break-all">
          {call.tool_name}
        </SheetTitle>
        <SheetDescription asChild>
          <div>
            <CallStatus call={call} />
          </div>
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-6 px-4 pb-8 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
        </dl>
        {call.error_message && (
          <section className="space-y-2">
            <h3 className="font-semibold">{t("audit-logs:error")}</h3>
            <pre
              tabIndex={0}
              className="max-h-[50dvh] overflow-auto rounded-md border bg-muted p-3 font-mono text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap"
            >
              {call.error_message}
            </pre>
          </section>
        )}
      </div>
    </SheetContent>
  );
}
