import { usePathname } from "next/navigation";
import { useContext } from "react";

import { TranslationsContext } from "@/components/providers/translations-provider";
import { localeOf, type SupportedLocale } from "@/lib/i18n";

export function useLocale(): SupportedLocale {
  const provided = useContext(TranslationsContext)?.locale;
  const pathname = usePathname();
  return provided ?? localeOf(pathname);
}
