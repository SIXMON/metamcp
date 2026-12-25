"use client";

import type { McpServer } from "@repo/zod-types";
import { Cable } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { useTestServer } from "@/components/mcp-servers/server-health";
import { PageHeader } from "@/components/page-header";
import { CheckStep } from "@/components/setup/check-step";
import { ConnectStep } from "@/components/setup/connect-step";
import { type Published, PublishStep } from "@/components/setup/publish-step";
import { ServerStep } from "@/components/setup/server-step";
import { type SetupStep, SetupSteps } from "@/components/setup/setup-steps";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/hooks/useAccess";
import { useRouter } from "@/hooks/useRouter";
import { useTranslations } from "@/hooks/useTranslations";
import { trpc } from "@/lib/trpc";

/** From a server to the first tool called by a client. */
function Setup() {
  const { t } = useTranslations();
  const { can, isLoading } = useAccess();
  const router = useRouter();
  // In the address: signing in to a server leaves this page and comes back
  const uuid = useSearchParams().get("server");
  const server = trpc.frontend.mcpServers.get.useQuery(
    { uuid: uuid ?? "" },
    { enabled: !!uuid },
  );
  const attention = trpc.frontend.attention.get.useQuery();
  const test = useTestServer();
  const [checked, setChecked] = useState(false);
  const [published, setPublished] = useState<Published>();
  const [firstCall, setFirstCall] = useState(false);

  const step: SetupStep = published
    ? "connect"
    : !uuid
      ? "server"
      : checked
        ? "publish"
        : "check";

  // What changed is above the button that was pressed
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    heading.current?.focus();
  }, [step]);

  const choose = (chosen: McpServer) => {
    router.replace(`/setup?server=${encodeURIComponent(chosen.uuid)}`);
    test.mutate({ uuid: chosen.uuid });
  };
  const restart = () => {
    test.reset();
    setChecked(false);
    router.replace("/setup");
  };

  const canPublish =
    can("namespaces.create") &&
    can("endpoints.create") &&
    can("api_keys.create");
  if (isLoading) return <Skeleton className="h-64" />;
  if (!canPublish) {
    return (
      <p className="text-muted-foreground">{t("home:wizard.notAllowed")}</p>
    );
  }

  return (
    <>
      <SetupSteps current={step} />
      <section className="space-y-4">
        <h2
          ref={heading}
          tabIndex={-1}
          className="text-xl font-semibold outline-none"
        >
          {t(`home:wizard.titles.${step}`)}
        </h2>
        {published ? (
          <ConnectStep published={published} firstCall={firstCall} />
        ) : !uuid ? (
          <ServerStep onChosen={choose} />
        ) : !server.data?.data ? (
          server.isPending ? (
            <Skeleton className="h-32" />
          ) : (
            <p role="alert">{t("home:wizard.serverGone")}</p>
          )
        ) : checked ? (
          <PublishStep
            server={server.data.data}
            onBack={() => setChecked(false)}
            onPublished={(result) => {
              setFirstCall(attention.data?.progress.called === false);
              setPublished(result);
            }}
          />
        ) : (
          <CheckStep
            server={server.data.data}
            testing={test.isPending}
            result={test.data}
            onTest={() => test.mutate({ uuid })}
            onEdited={() => test.mutate({ uuid })}
            onBack={restart}
            onNext={() => setChecked(true)}
          />
        )}
      </section>
    </>
  );
}

export default function SetupPage() {
  const { t } = useTranslations();
  return (
    <div className="max-w-3xl space-y-8">
      <PageHeader
        icon={Cable}
        title={t("home:wizard.title")}
        description={t("home:wizard.description")}
      />
      <Suspense>
        <Setup />
      </Suspense>
    </div>
  );
}
