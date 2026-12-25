"use client";

import { LayoutTemplate, Plus, Server } from "lucide-react";
import { useState } from "react";

import { Link } from "@/components/link";
import { CreateServerDialog } from "@/components/mcp-servers/create-server-dialog";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";

import { ExportImportButtons } from "./export-import-buttons";
import { McpServersList } from "./mcp-servers-list";

export default function McpServersPage() {
  const { t } = useTranslations();
  const { can } = useAccess();
  const canCreate = can("mcp_servers.create");
  const [adding, setAdding] = useState(false);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Server}
        title={t("mcp-servers:title")}
        description={t("mcp-servers:description")}
      >
        <Button variant="outline" asChild>
          <Link href="/mcp-servers/templates">
            <LayoutTemplate aria-hidden />
            {t("templates:title")}
          </Link>
        </Button>
        <ExportImportButtons canImport={canCreate} />
        {canCreate && (
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {t("mcp-servers:addServer")}
          </Button>
        )}
      </PageHeader>
      <McpServersList />
      <CreateServerDialog open={adding} onOpenChange={setAdding} />
    </div>
  );
}
