"use client";

import type { CreateServerFormData } from "@repo/zod-types";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRouter } from "@/hooks/useRouter";
import { useTranslations } from "@/hooks/useTranslations";

import { CreateServerForm } from "./create-server-form";

/** Adds a server, then opens its page, where it can be tested. */
export function CreateServerDialog({
  defaults,
  open,
  onOpenChange,
}: {
  defaults?: Partial<CreateServerFormData>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslations();
  const router = useRouter();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("mcp-servers:addServer")}</DialogTitle>
          <DialogDescription>
            {t("mcp-servers:addServerDescription")}
          </DialogDescription>
        </DialogHeader>
        <CreateServerForm
          defaults={defaults}
          onCancel={() => onOpenChange(false)}
          onCreated={(server) => {
            onOpenChange(false);
            router.push(`/mcp-servers/${server.uuid}`);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
