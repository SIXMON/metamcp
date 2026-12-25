import "../app/globals.css";

import localFont from "next/font/local";
import { PublicEnvScript } from "next-runtime-env";
import type { ReactNode } from "react";
import { Toaster } from "sonner";

import { loadTranslations, type SupportedLocale } from "../lib/i18n";
import { ThemeProvider } from "./providers/theme-provider";
import { TranslationsProvider } from "./providers/translations-provider";
import { TRPCProvider } from "./providers/trpc-provider";

const geistSans = localFont({
  src: "../app/fonts/GeistVF.woff",
  variable: "--font-geist-sans",
});
const geistMono = localFont({
  src: "../app/fonts/GeistMonoVF.woff",
  variable: "--font-geist-mono",
});

/** The document around every page, in the language it is read in. */
export async function Document({
  locale,
  children,
}: {
  locale: SupportedLocale;
  children: ReactNode;
}) {
  return (
    <html lang={locale} suppressHydrationWarning>
      {/* eslint-disable-next-line @next/next/no-head-element -- the rule is for the pages router, and only knows files named layout */}
      <head>
        <PublicEnvScript />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable}`}>
        <ThemeProvider>
          <TranslationsProvider
            locale={locale}
            translations={await loadTranslations(locale)}
          >
            <TRPCProvider>
              {children}
              <Toaster richColors position="top-right" closeButton />
            </TRPCProvider>
          </TranslationsProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
