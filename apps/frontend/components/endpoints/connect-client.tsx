"use client";

import type { Endpoint } from "@repo/zod-types";
import { Copy } from "lucide-react";
import { useState } from "react";

import { CopyBlock } from "@/components/copy-block";
import { Link } from "@/components/link";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCopy } from "@/hooks/useCopy";
import { useTranslations } from "@/hooks/useTranslations";
import {
  clientConfig,
  endpointUrls,
  MCP_CLIENTS,
  type McpClientName,
} from "@/lib/client-config";
import { getAppUrl } from "@/lib/env";

/** What to give each MCP client to connect it to an endpoint. */
export function ConnectClient({
  endpoint,
  apiKey,
}: {
  endpoint: Endpoint;
  /** Known just after it was created only */
  apiKey?: string;
}) {
  const { t } = useTranslations();
  const [client, setClient] = useState<McpClientName>("claude-code");
  const config = clientConfig(client, endpoint, getAppUrl(), apiKey);

  return (
    <Tabs
      value={client}
      onValueChange={(value) => setClient(value as McpClientName)}
      className="min-w-0"
    >
      <TabsList className="h-auto w-full flex-wrap justify-start">
        {MCP_CLIENTS.map((name) => (
          <TabsTrigger key={name} value={name} className="h-9 flex-none">
            {t(`endpoints:connect.clients.${name}`)}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={client} className="space-y-3 pt-2 text-sm">
        <p className="text-muted-foreground">
          {t(`endpoints:connect.${config.kind}`, { file: config.file ?? "" })}
        </p>
        <CopyBlock text={config.text} label={t("common:copy")} />
        {endpoint.enable_api_key_auth && !apiKey && (
          <p className="text-muted-foreground">
            {t("endpoints:connect.replaceKey")}{" "}
            <Link
              href="/api-keys"
              className="text-foreground underline underline-offset-4"
            >
              {t("endpoints:connect.createKey")}
            </Link>
          </p>
        )}
        {!endpoint.enable_api_key_auth && endpoint.enable_oauth && (
          <p className="text-muted-foreground">
            {t("endpoints:connect.oauth")}
          </p>
        )}
      </TabsContent>
    </Tabs>
  );
}

export function ConnectDialog({
  endpoint,
  onClose,
}: {
  endpoint: Endpoint | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslations();
  const copy = useCopy();
  if (!endpoint) return null;
  const urls = endpointUrls(getAppUrl(), endpoint.name);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t("endpoints:connect.title", { name: endpoint.name })}
          </DialogTitle>
          <DialogDescription>
            {t("endpoints:connect.description")}
          </DialogDescription>
        </DialogHeader>
        <ConnectClient endpoint={endpoint} />
        <section className="space-y-2 border-t pt-4">
          <h3 className="text-sm font-semibold">
            {t("endpoints:connect.addresses")}
          </h3>
          <ul className="divide-y rounded-md border text-sm">
            {(["http", "sse", "openApi", "openApiSchema"] as const).map(
              (kind) => (
                <li
                  key={kind}
                  className="flex items-center justify-between gap-3 py-1.5 pr-1.5 pl-3"
                >
                  <div className="min-w-0">
                    <p className="font-medium">
                      {t(`endpoints:connect.urls.${kind}`)}
                    </p>
                    <code className="font-mono text-xs break-all text-muted-foreground">
                      {urls[kind]}
                    </code>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("endpoints:connect.copyUrl", {
                      name: t(`endpoints:connect.urls.${kind}`),
                    })}
                    onClick={() => copy(urls[kind])}
                  >
                    <Copy aria-hidden />
                  </Button>
                </li>
              ),
            )}
          </ul>
          {endpoint.use_query_param_auth && (
            <p className="text-sm text-muted-foreground">
              {t("endpoints:connect.queryParam")}
            </p>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
