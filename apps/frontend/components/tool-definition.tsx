"use client";

import type { Tool } from "@repo/zod-types";

import { CodeBlock } from "@/components/ui/code-block";
import { useTranslations } from "@/hooks/useTranslations";
import { parametersOf } from "@/lib/namespace-tools";

/** What a tool does and what it takes. */
export function ToolDefinition({
  tool,
}: {
  tool: Pick<Tool, "description" | "toolSchema" | "annotations">;
}) {
  const { t } = useTranslations();
  const parameters = parametersOf(tool);
  return (
    <div className="space-y-6 text-sm">
      <p className="break-words whitespace-pre-wrap">
        {tool.description || t("namespaces:tools.noDescription")}
      </p>
      <section className="space-y-2">
        <h3 className="font-semibold">{t("namespaces:tools.parameters")}</h3>
        {parameters.length === 0 ? (
          <p className="text-muted-foreground">
            {t("namespaces:tools.noParameters")}
          </p>
        ) : (
          <dl className="divide-y rounded-md border">
            {parameters.map(({ name, type, description, required }) => (
              <div key={name} className="space-y-1 px-3 py-2.5">
                <dt className="flex flex-wrap items-baseline gap-x-2">
                  <code className="font-mono font-medium break-all">
                    {name}
                  </code>
                  <span className="text-xs text-muted-foreground">
                    {type}
                    {required && `, ${t("namespaces:tools.required")}`}
                  </span>
                </dt>
                {description && (
                  <dd className="break-words text-muted-foreground">
                    {description}
                  </dd>
                )}
              </div>
            ))}
          </dl>
        )}
      </section>
      <details>
        <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
          {t("namespaces:tools.schema")}
        </summary>
        <div className="mt-2">
          <CodeBlock language="json" maxHeight="300px" className="text-xs">
            {JSON.stringify(
              {
                annotations: tool.annotations ?? undefined,
                inputSchema: tool.toolSchema,
              },
              null,
              2,
            )}
          </CodeBlock>
        </div>
      </details>
    </div>
  );
}
