import { cookies } from "next/headers";
import type { ReactNode } from "react";

import { Document } from "@/components/document";
import { isSupportedLocale } from "@/lib/i18n";

export { metadata } from "@/lib/metadata";

/** Providers only know one address: the language is not part of it. */
export default async function OAuthLayout({
  children,
}: {
  children: ReactNode;
}) {
  const preferred = (await cookies()).get("preferred-language")?.value;
  return (
    <Document locale={isSupportedLocale(preferred) ? preferred : "en"}>
      {children}
    </Document>
  );
}
