"use client";

import { Languages } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTranslations } from "@/hooks/useTranslations";
import {
  getLocalizedPath,
  isSupportedLocale,
  LOCALE_NAMES,
  SUPPORTED_LOCALES,
} from "@/lib/i18n";

/** The choice of language, for a menu. */
export function LanguageChoices() {
  const { locale: current } = useTranslations();
  const router = useRouter();
  const pathname = usePathname();

  const change = (language: string) => {
    if (language === current || !isSupportedLocale(language)) return;
    // Remembered for the addresses without a language
    document.cookie = `preferred-language=${language}; path=/; max-age=${60 * 60 * 24 * 365}; SameSite=Lax`;
    router.push(
      `${getLocalizedPath(pathname, language)}${window.location.search}${window.location.hash}`,
    );
  };

  return (
    <DropdownMenuRadioGroup value={current} onValueChange={change}>
      {SUPPORTED_LOCALES.map((locale) => (
        <DropdownMenuRadioItem key={locale} value={locale} lang={locale}>
          {LOCALE_NAMES[locale]}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

export function LanguageSwitcher() {
  const { locale } = useTranslations();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="gap-2">
          <Languages className="h-4 w-4" />
          <span>{LOCALE_NAMES[locale]}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <LanguageChoices />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
