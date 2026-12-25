"use client";

import NextLink from "next/link";
import type { ComponentProps } from "react";

import { useLocale } from "@/hooks/useLocale";
import { getLocalizedPath } from "@/lib/i18n";

/** A link to another page, in the language the person is reading. */
export function Link({
  href,
  ...props
}: Omit<ComponentProps<typeof NextLink>, "href"> & { href: string }) {
  const locale = useLocale();
  return (
    <NextLink
      href={href.startsWith("/") ? getLocalizedPath(href, locale) : href}
      {...props}
    />
  );
}
