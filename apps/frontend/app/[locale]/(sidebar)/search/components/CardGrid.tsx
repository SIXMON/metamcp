"use client";

import { type CreateServerFormData, McpServerTypeEnum } from "@repo/zod-types";
import { ExternalLink, Plus } from "lucide-react";
import { useState } from "react";

import { CreateServerDialog } from "@/components/mcp-servers/create-server-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAccess } from "@/hooks/useAccess";
import { useTranslations } from "@/hooks/useTranslations";
import { formatArgs } from "@/lib/server-config-text";
import type { SearchIndex } from "@/types/search";

const formOf = (item: SearchIndex[string]): Partial<CreateServerFormData> => ({
  name: item.name.replace(/[^a-zA-Z0-9_-]/g, "-").replace(/_{2,}/g, "_"),
  description: item.description,
  type: McpServerTypeEnum.enum.STDIO,
  command: item.command,
  args: formatArgs(item.args ?? []),
  env: (item.envs ?? []).map((env) => `${env}=`).join("\n"),
});

export default function CardGrid({ items }: { items: SearchIndex }) {
  const { t } = useTranslations();
  const { can } = useAccess();
  // Servers of the catalogue run through a local command
  const canAdd = can("mcp_servers.create_stdio");
  const [toAdd, setToAdd] = useState<Partial<CreateServerFormData>>();

  return (
    <>
      {!canAdd && (
        <p className="text-sm text-muted-foreground">
          {t("access:stdioRequiresPermission")}
        </p>
      )}
      {/* By the width of the page: the menu takes its share of the window */}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-4">
        {Object.entries(items).map(([key, item]) => (
          <li key={key} className="min-w-0">
            <Card className="h-full">
              <CardHeader>
                <CardTitle className="break-words">{item.name}</CardTitle>
                <CardDescription className="break-words">
                  {item.description}
                </CardDescription>
              </CardHeader>
              <CardContent className="grow space-y-3 text-sm">
                <code className="block rounded-md bg-muted px-3 py-2 font-mono break-all">
                  {[item.command, ...(item.args ?? [])].join(" ")}
                </code>
                {item.envs.length > 0 && (
                  <div className="space-y-1.5">
                    <p>{t("search:card.envVars")}</p>
                    <div className="flex flex-wrap gap-1">
                      {item.envs.map((env) => (
                        <Badge
                          key={env}
                          variant="secondary"
                          className="max-w-full font-mono break-all whitespace-normal"
                        >
                          {env}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
              <CardFooter className="flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => setToAdd(formOf(item))}
                  disabled={!canAdd}
                >
                  <Plus aria-hidden />
                  {t("mcp-servers:addServer")}
                </Button>
                {item.githubUrl && (
                  <Button variant="outline" size="sm" asChild>
                    <a
                      href={item.githubUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink aria-hidden />
                      GitHub
                    </a>
                  </Button>
                )}
              </CardFooter>
            </Card>
          </li>
        ))}
      </ul>
      <CreateServerDialog
        defaults={toAdd}
        open={!!toAdd}
        onOpenChange={(open) => !open && setToAdd(undefined)}
      />
    </>
  );
}
