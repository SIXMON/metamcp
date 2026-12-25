"use client";

import { Package, Plus } from "lucide-react";
import { useState } from "react";

import { NamespaceDialog } from "@/components/namespaces/namespace-dialog";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/hooks/useAccess";
import { useRouter } from "@/hooks/useRouter";
import { useTranslations } from "@/hooks/useTranslations";

import { NamespacesList } from "./namespaces-list";

export default function NamespacesPage() {
  const { t } = useTranslations();
  const { can } = useAccess();
  const router = useRouter();
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Package}
        title={t("namespaces:title")}
        description={t("namespaces:description")}
      >
        {can("namespaces.create") && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden />
            {t("namespaces:createNamespace")}
          </Button>
        )}
      </PageHeader>
      <NamespacesList />
      <NamespaceDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSaved={({ uuid }) => router.push(`/namespaces/${uuid}`)}
      />
    </div>
  );
}
