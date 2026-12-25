import { useCallback, useContext } from "react";

import { TranslationsContext } from "@/components/providers/translations-provider";
import { getTranslation } from "@/lib/i18n";

/** The texts of the page's language, sent with the page itself. */
export function useTranslations() {
  const context = useContext(TranslationsContext);
  if (!context) throw new Error("useTranslations outside of a page");
  const { locale, translations } = context;

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) =>
      getTranslation(translations, key, params, locale),
    [translations, locale],
  );

  return { t, locale };
}
