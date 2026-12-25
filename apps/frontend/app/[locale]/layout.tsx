import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { Document } from "@/components/document";
import { isSupportedLocale } from "@/lib/i18n";

export { metadata } from "@/lib/metadata";

interface LocaleLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

export default async function LocaleLayout({
  children,
  params,
}: LocaleLayoutProps) {
  const { locale } = await params;
  if (!isSupportedLocale(locale)) {
    notFound();
  }
  return <Document locale={locale}>{children}</Document>;
}
