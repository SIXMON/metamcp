"use client";

import type { Endpoint, McpServer, Namespace } from "@repo/zod-types";
import { type FormEvent, useRef, useState } from "react";

import { AuthError } from "@/components/auth-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/hooks/useAccess";
import { useRetryField } from "@/hooks/useRetryField";
import { useTranslations } from "@/hooks/useTranslations";
import { endpointUrls } from "@/lib/client-config";
import { getAppUrl } from "@/lib/env";
import { trpc } from "@/lib/trpc";

const NAME_PATTERN = /^[a-zA-Z0-9_-]+$/;

export interface Published {
  endpoint: Endpoint;
  /** Shown once: MetaMCP does not keep it */
  apiKey: string;
}

/**
 * Makes a server reachable: a namespace that holds it, an endpoint that
 * publishes the namespace, and a key limited to that endpoint.
 */
export function PublishStep({
  server,
  onPublished,
  onBack,
}: {
  server: McpServer;
  onPublished: (published: Published) => void;
  onBack: () => void;
}) {
  const { t } = useTranslations();
  const { isAdmin } = useAccess();
  const utils = trpc.useUtils();
  const createNamespace = trpc.frontend.namespaces.create.useMutation();
  const createEndpoint = trpc.frontend.endpoints.create.useMutation();
  const createKey = trpc.frontend.apiKeys.create.useMutation();
  const [name, setName] = useState(server.name);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const field = useRetryField(!!error, busy);
  // What a first try already created: the next one goes on from there
  const created = useRef<{ namespace?: Namespace; endpoint?: Endpoint }>({});

  const publish = async (): Promise<Published> => {
    // For everyone when the server is
    const user_id = isAdmin && server.user_id === null ? null : undefined;
    const done = created.current;
    if (!done.namespace) {
      const { data, message } = await createNamespace.mutateAsync({
        name,
        mcpServerUuids: [server.uuid],
        user_id,
      });
      if (!data) throw new Error(message);
      done.namespace = data;
    }
    if (!done.endpoint) {
      const { data, message } = await createEndpoint.mutateAsync({
        name,
        namespaceUuid: done.namespace.uuid,
        enableApiKeyAuth: true,
        enableMaxRate: false,
        enableClientMaxRate: false,
        createMcpServer: false,
        user_id,
      });
      if (!data) throw new Error(message);
      done.endpoint = data;
    }
    const { key } = await createKey.mutateAsync({
      name,
      scope: "endpoints",
      endpoint_uuids: [done.endpoint.uuid],
    });
    return { endpoint: done.endpoint, apiKey: key };
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!NAME_PATTERN.test(name)) {
      setError(t("home:wizard.nameInvalid"));
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      onPublished(await publish());
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message : "";
      setError(
        /already exists/i.test(reason)
          ? t("home:wizard.nameTaken", { name })
          : reason || t("common:unexpectedError"),
      );
      setBusy(false);
    } finally {
      utils.frontend.namespaces.invalidate();
      utils.frontend.endpoints.invalidate();
      utils.frontend.apiKeys.invalidate();
      utils.frontend.attention.get.invalidate();
    }
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      <p className="max-w-prose text-muted-foreground">
        {t("home:wizard.publishHelp")}
      </p>
      {error && <AuthError>{error}</AuthError>}
      <div className="space-y-2">
        <Label htmlFor="publish-name">{t("home:wizard.name")}</Label>
        <Input
          ref={field}
          id="publish-name"
          value={name}
          onChange={(event) => setName(event.target.value.trim())}
          maxLength={100}
          disabled={busy}
          aria-invalid={!!error}
          aria-describedby="publish-address"
          autoComplete="off"
          spellCheck={false}
          required
        />
        <p
          id="publish-address"
          className="font-mono text-xs break-all text-muted-foreground"
        >
          {endpointUrls(getAppUrl(), name || "…").http}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {t(busy ? "home:wizard.publishing" : "home:wizard.publish")}
        </Button>
        <Button type="button" variant="ghost" onClick={onBack} disabled={busy}>
          {t("common:back")}
        </Button>
      </div>
    </form>
  );
}
