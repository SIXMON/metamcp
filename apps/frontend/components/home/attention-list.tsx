"use client";

import type { AttentionItem, AttentionKind } from "@repo/zod-types";
import {
  ChevronRight,
  CircleAlert,
  CircleArrowUp,
  CircleCheck,
  Hand,
  KeyRound,
  LogIn,
  type LucideIcon,
  ShieldAlert,
} from "lucide-react";
import type { ReactNode } from "react";

import { RelativeTime, ShortDate } from "@/components/date-time";
import { Link } from "@/components/link";
import { useTranslations } from "@/hooks/useTranslations";
import { cn } from "@/lib/utils";

const LOOKS: Record<AttentionKind, { icon: LucideIcon; className: string }> = {
  vulnerability: { icon: ShieldAlert, className: "text-tone-danger" },
  server_error: { icon: CircleAlert, className: "text-tone-danger" },
  server_auth: { icon: LogIn, className: "text-tone-admin" },
  api_key_expiry: { icon: KeyRound, className: "text-tone-admin" },
  tools_review: { icon: Hand, className: "text-tone-admin" },
  update: { icon: CircleArrowUp, className: "text-tone-editor" },
};

/** What someone has to deal with, the most pressing first. */
export function AttentionList({ items }: { items: AttentionItem[] }) {
  const { t } = useTranslations();
  // Updates are no problem, and have a page of their own
  const updates = items.filter(({ kind }) => kind === "update");
  const problems = items.filter(({ kind }) => kind !== "update");

  if (items.length === 0) {
    return (
      <p className="flex items-center gap-3 rounded-lg border p-5">
        <CircleCheck className="size-5 shrink-0 text-tone-sso" aria-hidden />
        {t("home:nothing")}
      </p>
    );
  }
  return (
    <ul className="divide-y rounded-lg border">
      {problems.map((item) => (
        <Row
          key={`${item.kind}-${item.subject.uuid}`}
          kind={item.kind}
          href={
            item.kind === "api_key_expiry"
              ? "/api-keys"
              : item.kind === "tools_review"
                ? `/namespaces/${item.subject.uuid}`
                : `/mcp-servers/${item.subject.uuid}`
          }
          title={<Title item={item} />}
          details={<Details item={item} />}
        />
      ))}
      {updates.length > 0 && (
        <Row
          kind="update"
          href="/updates"
          title={t("home:items.update", { count: updates.length })}
          details={updates.map(({ subject }) => subject.name).join(", ")}
        />
      )}
    </ul>
  );
}

function Row({
  kind,
  href,
  title,
  details,
}: {
  kind: AttentionKind;
  href: string;
  title: ReactNode;
  details: ReactNode;
}) {
  const { icon: Icon, className } = LOOKS[kind];
  return (
    <li>
      <Link
        href={href}
        className="flex items-center gap-4 p-4 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <Icon className={cn("size-5 shrink-0", className)} aria-hidden />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="block font-medium break-words">{title}</span>
          <span className="block text-sm break-words text-muted-foreground empty:hidden">
            {details}
          </span>
        </span>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </Link>
    </li>
  );
}

const isExpired = ({ expiresAt }: AttentionItem) =>
  !!expiresAt && new Date(expiresAt) <= new Date();

function Title({ item }: { item: AttentionItem }) {
  const { t } = useTranslations();
  const kind =
    item.kind === "api_key_expiry" && isExpired(item)
      ? "api_key_expired"
      : item.kind;
  return t(`home:items.${kind}`, {
    name: item.subject.name,
    count: item.count ?? 0,
  });
}

function Details({ item }: { item: AttentionItem }) {
  const { t } = useTranslations();
  switch (item.kind) {
    case "server_error":
    case "server_auth":
      return item.since ? (
        <>
          {t("home:details.since")} <RelativeTime date={item.since} />
        </>
      ) : null;
    case "vulnerability":
      return [
        item.severity && t(`home:severity.${item.severity}`),
        item.version && t("home:details.fix", { version: item.version }),
      ]
        .filter(Boolean)
        .join(" ");
    case "api_key_expiry":
      return item.expiresAt ? <ShortDate date={item.expiresAt} /> : null;
    default:
      return t("home:details.held");
  }
}
