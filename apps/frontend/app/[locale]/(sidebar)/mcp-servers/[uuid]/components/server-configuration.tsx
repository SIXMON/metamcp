"use client";

import type { McpServer } from "@repo/zod-types";
import { Eye, EyeOff } from "lucide-react";
import { type ReactNode, useState } from "react";

import { ShortDate } from "@/components/date-time";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/hooks/useTranslations";

/** How MetaMCP starts a server, or reaches it. */
export function ServerConfiguration({ server }: { server: McpServer }) {
  const { t } = useTranslations();
  const headers = Object.entries(server.headers);
  const env = Object.entries(server.env);
  const forwarded = Object.entries(server.forward_headers ?? {});

  return (
    <section
      aria-labelledby="server-configuration"
      className="space-y-4 rounded-lg border p-6"
    >
      <h2 id="server-configuration" className="text-lg font-semibold">
        {t("mcp-servers:detail.configuration")}
      </h2>
      <dl className="grid gap-x-8 gap-y-4 text-sm md:grid-cols-2">
        <Item label={t("mcp-servers:detail.type")}>
          {t(`mcp-servers:types.${server.type}`)}
        </Item>
        <Item label={t("mcp-servers:detail.created")}>
          <ShortDate date={server.created_at} />
        </Item>
        <Item label={t("mcp-servers:detail.uuid")}>
          <code className="font-mono break-all">{server.uuid}</code>
        </Item>
        {(server.command || server.args.length > 0) && (
          <Item label={t("mcp-servers:detail.command")} wide>
            <Code>
              {[server.command, ...server.args].filter(Boolean).join(" ")}
            </Code>
          </Item>
        )}
        {server.url && (
          <Item label={t("mcp-servers:detail.url")} wide>
            <Code>{server.url}</Code>
          </Item>
        )}
        {server.bearerToken && (
          <Item label={t("mcp-servers:detail.authBearerToken")} wide>
            <Secrets values={[["Bearer", server.bearerToken]]} />
          </Item>
        )}
        {headers.length > 0 && (
          <Item label={t("mcp-servers:detail.customHeaders")} wide>
            <Secrets values={headers} />
          </Item>
        )}
        {env.length > 0 && (
          <Item label={t("mcp-servers:detail.environmentVariables")} wide>
            <Secrets values={env} />
          </Item>
        )}
        {forwarded.length > 0 && (
          <Item label={t("mcp-servers:forwardHeaders")} wide>
            <ul className="space-y-1">
              {forwarded.map(([from, to]) => (
                <li key={from}>
                  <Code>
                    {from === to
                      ? from
                      : t("mcp-servers:detail.sentAs", { from, to })}
                  </Code>
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {t("mcp-servers:forwardHeadersWarning")}
            </p>
          </Item>
        )}
      </dl>
    </section>
  );
}

function Item({
  label,
  wide,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={wide ? "min-w-0 md:col-span-2" : "min-w-0"}>
      <dt className="mb-1 text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="block rounded-md bg-muted px-3 py-2 font-mono break-all">
      {children}
    </code>
  );
}

/** Names and values, each value hidden until asked for. */
function Secrets({ values }: { values: [name: string, value: string][] }) {
  const { t } = useTranslations();
  const [shown, setShown] = useState<string[]>([]);
  return (
    <ul className="divide-y divide-border rounded-md bg-muted">
      {values.map(([name, value]) => {
        const isShown = shown.includes(name);
        const Icon = isShown ? EyeOff : Eye;
        return (
          <li
            key={name}
            className="flex items-center justify-between gap-3 py-1 pr-1 pl-3 font-mono"
          >
            <p className="min-w-0 break-all">
              <span className="font-medium">{name}</span>{" "}
              <span className="text-muted-foreground">
                {isShown ? value : "••••••••"}
              </span>
            </p>
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0"
              aria-pressed={isShown}
              aria-label={t(
                isShown
                  ? "mcp-servers:detail.hideValueOf"
                  : "mcp-servers:detail.showValueOf",
                { name },
              )}
              onClick={() =>
                setShown((current) =>
                  isShown
                    ? current.filter((other) => other !== name)
                    : [...current, name],
                )
              }
            >
              <Icon aria-hidden />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
