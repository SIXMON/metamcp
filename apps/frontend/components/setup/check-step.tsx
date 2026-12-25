"use client";

import type { McpServer, TestMcpServerResponse } from "@repo/zod-types";
import { CircleAlert, CircleCheck, LoaderCircle, LogIn } from "lucide-react";
import { useState } from "react";

import { EditMcpServer } from "@/components/edit-mcp-server";
import { Link } from "@/components/link";
import { HealthChip } from "@/components/mcp-servers/server-health";
import { Button } from "@/components/ui/button";
import { hasAccessLevel } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";

const SHOWN_TOOLS = 12;

/** Whether the server works, before clients depend on it. */
export function CheckStep({
  server,
  testing,
  result,
  onTest,
  onEdited,
  onBack,
  onNext,
}: {
  server: McpServer;
  testing: boolean;
  result?: TestMcpServerResponse;
  onTest: () => void;
  onEdited: (server: McpServer) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslations();
  const [editing, setEditing] = useState(false);
  const canEdit = hasAccessLevel(
    server.access ?? { level: "manage", reason: "owner" },
    "edit",
  );
  const works =
    result?.success ?? (!result && server.health?.status === "working");

  return (
    <div className="space-y-6">
      <div className="space-y-4" aria-live="polite">
        {testing ? (
          <p className="flex items-center gap-3">
            <LoaderCircle
              className="size-5 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-hidden
            />
            {t("home:wizard.testing", { name: server.name })}
          </p>
        ) : result?.success ? (
          <Tools name={server.name} tools={result.tools ?? []} />
        ) : result ? (
          <Failure server={server} result={result} />
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="font-medium">{server.name}</p>
            {server.health && <HealthChip status={server.health.status} />}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {works && !testing && (
          <Button onClick={onNext}>{t("home:wizard.continue")}</Button>
        )}
        {canEdit && !testing && !result?.success && (
          <Button variant={works ? "outline" : "default"} onClick={onTest}>
            {t(result ? "mcp-servers:health.retry" : "mcp-servers:health.test")}
          </Button>
        )}
        {canEdit && result && !result.success && !testing && (
          <Button variant="outline" onClick={() => setEditing(true)}>
            {t("home:wizard.editServer")}
          </Button>
        )}
        <Button variant="ghost" onClick={onBack} disabled={testing}>
          {t("home:wizard.otherServer")}
        </Button>
      </div>

      <EditMcpServer
        server={server}
        isOpen={editing}
        onClose={() => setEditing(false)}
        onSuccess={(edited) => {
          setEditing(false);
          onEdited(edited);
        }}
      />
    </div>
  );
}

function Tools({ name, tools }: { name: string; tools: { name: string }[] }) {
  const { t } = useTranslations();
  const more = tools.length - SHOWN_TOOLS;
  return (
    <>
      <p className="flex items-center gap-3 font-medium">
        <CircleCheck className="size-5 shrink-0 text-tone-sso" aria-hidden />
        {t("home:wizard.works", { name, count: tools.length })}
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {tools.slice(0, SHOWN_TOOLS).map((tool) => (
          <li
            key={tool.name}
            className="rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-xs break-all"
          >
            {tool.name}
          </li>
        ))}
        {more > 0 && (
          <li className="px-1 py-0.5 text-xs text-muted-foreground">
            {t("home:wizard.moreTools", { count: more })}
          </li>
        )}
      </ul>
    </>
  );
}

function Failure({
  server,
  result,
}: {
  server: McpServer;
  result: TestMcpServerResponse;
}) {
  const { t } = useTranslations();
  const [reason, ...output] = (result.message ?? "").split("\n\n");
  if (result.authRequired && server.url) {
    return (
      <div className="space-y-3">
        <p className="flex items-center gap-3 font-medium">
          <LogIn className="size-5 shrink-0 text-tone-admin" aria-hidden />
          {t("home:items.server_auth", { name: server.name })}
        </p>
        <p className="max-w-prose text-muted-foreground">
          {t("home:wizard.signInHelp")}
        </p>
        <Button asChild variant="outline">
          <Link href={`/mcp-servers/${server.uuid}`}>
            {t("home:wizard.openServer")}
          </Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-3 font-medium">
        <CircleAlert className="size-5 shrink-0 text-tone-danger" aria-hidden />
        {t("home:items.server_error", { name: server.name })}
      </p>
      {reason && <p className="max-w-prose text-sm break-words">{reason}</p>}
      {output.length > 0 && (
        <pre
          tabIndex={0}
          aria-label={t("mcp-servers:health.output")}
          className="max-h-64 overflow-auto rounded-md border bg-muted/50 p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap"
        >
          {output.join("\n\n")}
        </pre>
      )}
    </div>
  );
}
