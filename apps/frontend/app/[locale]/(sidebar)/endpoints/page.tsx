"use client";

import type { Endpoint } from "@repo/zod-types";
import { Link as LinkIcon, Plus } from "lucide-react";
import { useState } from "react";

import { ConnectDialog } from "@/components/endpoints/connect-client";
import { EndpointDialog } from "@/components/endpoints/endpoint-dialog";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";

import { EndpointsList } from "./endpoints-list";

export default function EndpointsPage() {
  const { t } = useTranslations();
  const { can } = useAccess();
  const [createOpen, setCreateOpen] = useState(false);
  const [created, setCreated] = useState<Endpoint>();

  return (
    <div className="space-y-6">
      <PageHeader
        icon={LinkIcon}
        title={t("endpoints:title")}
        description={t("endpoints:description")}
      >
        {can("endpoints.create") && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden />
            {t("endpoints:createEndpoint")}
          </Button>
        )}
      </PageHeader>
      <EndpointsList />
      <EndpointDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSaved={setCreated}
      />
      <ConnectDialog endpoint={created} onClose={() => setCreated(undefined)} />
    </div>
  );
}
