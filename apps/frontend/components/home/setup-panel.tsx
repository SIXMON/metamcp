"use client";

import type { SetupProgress } from "@repo/zod-types";
import { Check } from "lucide-react";
import type { ReactNode } from "react";

import { Link } from "@/components/link";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { cn } from "@/lib/utils";

/**
 * What is left before a client can use the first tools; nothing once one did.
 */
export function SetupPanel({ progress }: { progress: SetupProgress }) {
  const { t } = useTranslations();
  const { can } = useAccess();
  if (progress.called) return null;

  const { servers, endpoints, apiKeys } = progress;
  const canPublish = can("namespaces.create") && can("endpoints.create");

  if (!canPublish || (servers === 0 && !can("mcp_servers.create"))) {
    return (
      <Panel
        title={t("home:setup.title")}
        text={t(endpoints > 0 ? "home:setup.shared" : "home:setup.nothing")}
      >
        {endpoints > 0 && (
          <Button asChild>
            <Link href="/endpoints">{t("home:setup.showEndpoints")}</Link>
          </Button>
        )}
      </Panel>
    );
  }

  const ready = endpoints > 0 && apiKeys > 0;
  const steps = [
    { name: "server", done: servers > 0 },
    { name: "endpoint", done: endpoints > 0 },
    { name: "key", done: apiKeys > 0 },
    { name: "call", done: false },
  ];
  const next = steps.findIndex(({ done }) => !done);
  return (
    <Panel title={t("home:setup.title")} text={t("home:setup.text")}>
      <ol className="grid gap-3 text-sm sm:grid-cols-2">
        {steps.map(({ name, done }, index) => (
          <li key={name} className="flex items-center gap-3">
            <span
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full border text-xs font-medium tabular-nums",
                done && "border-tone-sso/25 bg-tone-sso/10 text-tone-sso",
                index === next && "border-primary text-primary",
              )}
              aria-hidden
            >
              {done ? <Check className="size-3.5" /> : index + 1}
            </span>
            <span className={cn(done && "text-muted-foreground")}>
              {t(`home:setup.steps.${name}`)}
              {done && <span className="sr-only"> {t("home:setup.done")}</span>}
            </span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        {ready && (
          <Button asChild>
            <Link href="/endpoints">{t("home:setup.showEndpoints")}</Link>
          </Button>
        )}
        <Button asChild variant={ready ? "outline" : "default"}>
          <Link href="/setup">
            {t(ready ? "home:setup.another" : "home:setup.start")}
          </Link>
        </Button>
      </div>
    </Panel>
  );
}

function Panel({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <section
      aria-labelledby="setup-title"
      className="space-y-5 rounded-lg border border-primary/30 bg-primary/5 p-6"
    >
      <div className="space-y-1">
        <h2 id="setup-title" className="text-xl font-semibold">
          {title}
        </h2>
        <p className="max-w-prose text-muted-foreground">{text}</p>
      </div>
      {children}
    </section>
  );
}
