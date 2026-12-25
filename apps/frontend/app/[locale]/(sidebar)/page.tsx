"use client";

import { House } from "lucide-react";

import { AttentionList } from "@/components/home/attention-list";
import { SetupPanel } from "@/components/home/setup-panel";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

export default function HomePage() {
  const { t } = useTranslations();
  const { me } = useAccess();
  const { data, error, refetch } = trpc.frontend.attention.get.useQuery();
  const { items = [], progress } = data ?? {};

  return (
    <div className="max-w-4xl space-y-8">
      <PageHeader icon={House} title={t("navigation:home")} />
      {error ? (
        <div role="alert" className="space-y-3 rounded-lg border p-5">
          <p>{t("home:loadError", { error: error.message })}</p>
          <Button variant="outline" onClick={() => refetch()}>
            {t("home:retry")}
          </Button>
        </div>
      ) : !me || !progress ? (
        <div className="space-y-3" aria-busy>
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-40" />
        </div>
      ) : (
        <>
          <SetupPanel progress={progress} />
          {/* Without a server, there is nothing to look after yet */}
          {(items.length > 0 || progress.servers > 0) && (
            <section aria-labelledby="attention" className="space-y-3">
              <h2 id="attention" className="text-xl font-semibold">
                {t("home:toDeal")}
              </h2>
              <AttentionList items={items} />
            </section>
          )}
        </>
      )}
    </div>
  );
}
