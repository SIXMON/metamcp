import type { useTranslations } from "@/hooks/useTranslations";

type Translate = ReturnType<typeof useTranslations>["t"];

/** What better-auth answers when it refuses something. */
interface AuthError {
  code?: string;
  status?: number;
  message?: string;
}

const KNOWN_ERRORS = new Set([
  "INVALID_PASSWORD",
  "INVALID_CODE",
  "INVALID_BACKUP_CODE",
  "INVALID_TWO_FACTOR_COOKIE",
  "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE",
  "ACCOUNT_TEMPORARILY_LOCKED",
]);

/** The reason of a refusal, in the language of the person. */
export function authErrorText(error: AuthError, t: Translate): string {
  if (error.code && KNOWN_ERRORS.has(error.code)) {
    return t(`account:errors.${error.code}`);
  }
  if (error.status === 429) return t("account:errors.tooMany");
  return error.message || t("account:errors.generic");
}
