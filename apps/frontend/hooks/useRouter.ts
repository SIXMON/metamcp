import { useRouter as useNextRouter } from "next/navigation";
import { useMemo } from "react";

import { getLocalizedPath } from "@/lib/i18n";

import { useLocale } from "./useLocale";

/** Goes to another page, in the language the person is reading. */
export function useRouter() {
  const router = useNextRouter();
  const locale = useLocale();
  return useMemo(
    () => ({
      ...router,
      push: (path: string) => router.push(getLocalizedPath(path, locale)),
      replace: (path: string) => router.replace(getLocalizedPath(path, locale)),
    }),
    [router, locale],
  );
}
