"use client";

import { Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useCopy } from "@/hooks/useCopy";
import { useTranslations } from "@/hooks/useTranslations";

/** A key just created. MetaMCP only keeps a fingerprint: it is shown once. */
export function NewKey({
  value,
  onDone,
}: {
  value: string;
  onDone?: () => void;
}) {
  const { t } = useTranslations();
  const copy = useCopy();
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 rounded-md border bg-muted/50 p-2 pl-3">
        <code className="min-w-0 flex-1 font-mono text-sm break-all select-all">
          {value}
        </code>
        <Button
          variant="outline"
          size="icon"
          aria-label={t("api-keys:copyKey")}
          onClick={() => copy(value)}
        >
          <Copy aria-hidden />
        </Button>
      </div>
      {onDone && (
        <Button onClick={onDone} className="w-full">
          {t("api-keys:copied")}
        </Button>
      )}
    </div>
  );
}
