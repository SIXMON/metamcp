"use client";

import { CircleCheck, LoaderCircle } from "lucide-react";

import { NewKey } from "@/components/api-keys/new-key";
import { ConnectClient } from "@/components/endpoints/connect-client";
import { Link } from "@/components/link";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

import type { Published } from "./publish-step";

const WAIT_MS = 5000;

/** What to paste in a client, until it calls its first tool. */
export function ConnectStep({
  published: { endpoint, apiKey },
  firstCall,
}: {
  published: Published;
  /** Nobody called a tool yet: the first call is worth telling */
  firstCall: boolean;
}) {
  const { t } = useTranslations();
  const { data } = trpc.frontend.attention.get.useQuery(undefined, {
    enabled: firstCall,
    refetchInterval: ({ state }) =>
      state.data?.progress.called ? false : WAIT_MS,
  });
  const called = !!data?.progress.called;

  return (
    <div className="space-y-8">
      <ConnectClient endpoint={endpoint} apiKey={apiKey} />
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">{t("api-keys:keyOnceTitle")}</h2>
        <p className="max-w-prose text-sm text-muted-foreground">
          {t("home:wizard.keyHelp")}
        </p>
        <NewKey value={apiKey} />
      </section>
      {firstCall && (
        <p
          role="status"
          className="flex items-center gap-3 rounded-lg border p-4 text-sm"
        >
          {called ? (
            <CircleCheck
              className="size-5 shrink-0 text-tone-sso"
              aria-hidden
            />
          ) : (
            <LoaderCircle
              className="size-5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
              aria-hidden
            />
          )}
          {t(called ? "home:wizard.called" : "home:wizard.waiting")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href="/">{t("home:wizard.finish")}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={`/namespaces/${endpoint.namespace_uuid}`}>
            {t("home:wizard.chooseTools")}
          </Link>
        </Button>
      </div>
    </div>
  );
}
