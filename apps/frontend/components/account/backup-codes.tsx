"use client";

import { Download } from "lucide-react";

import { CopyBlock } from "@/components/copy-block";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { useTranslations } from "@/hooks/useTranslations";
import { getAppUrl } from "@/lib/env";

/** Codes to keep somewhere: they are shown once. */
export function BackupCodes({
  codes,
  onDone,
}: {
  codes: string[];
  onDone: () => void;
}) {
  const { t } = useTranslations();
  const text = codes.join("\n");
  const save = () => {
    const url = URL.createObjectURL(
      new Blob([`MetaMCP (${getAppUrl()})\n\n${text}\n`], {
        type: "text/plain",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "metamcp-backup-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-4">
      <CopyBlock text={text} label={t("account:twoFactor.copyCodes")} />
      <DialogFooter>
        <Button variant="outline" onClick={save}>
          <Download aria-hidden />
          {t("account:twoFactor.downloadCodes")}
        </Button>
        <Button onClick={onDone}>{t("account:twoFactor.codesKept")}</Button>
      </DialogFooter>
    </div>
  );
}
