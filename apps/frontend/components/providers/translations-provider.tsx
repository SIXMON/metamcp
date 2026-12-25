"use client";

import { createContext, type ReactNode, useMemo } from "react";

import type { SupportedLocale, Translations } from "@/lib/i18n";

export const TranslationsContext = createContext<{
  locale: SupportedLocale;
  translations: Translations;
} | null>(null);

export function TranslationsProvider({
  locale,
  translations,
  children,
}: {
  locale: SupportedLocale;
  translations: Translations;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({ locale, translations }),
    [locale, translations],
  );
  return (
    <TranslationsContext.Provider value={value}>
      {children}
    </TranslationsContext.Provider>
  );
}
