import { useMemoizedFn } from "ahooks";
import { type ExternalToast, toast } from "sonner";

import { useTranslations } from "@/hooks/useTranslations";
import { copyText } from "@/lib/clipboard";

/** Copies text and tells the user whether it worked. */
export function useCopy() {
  const { t } = useTranslations();
  return useMemoizedFn(
    async (text: string, success?: string, options?: ExternalToast) => {
      if (await copyText(text)) {
        toast.success(success ?? t("common:copied"), options);
      } else {
        toast.error(t("common:copyFailed"));
      }
    },
  );
}
