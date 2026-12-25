// Client-side i18n utilities
export const SUPPORTED_LOCALES = ["en", "fr", "zh", "ko", "pt", "es"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const LOCALE_NAMES = {
  en: "English",
  fr: "Français",
  zh: "中文",
  ko: "한국어",
  pt: "Português",
  es: "Español",
} as const;

// Translation dictionaries are arbitrarily nested string trees loaded from JSON
export type TranslationValue = string | { [key: string]: TranslationValue };

// One file of public/locales/<language>/ each
const NAMESPACES = [
  "common",
  "auth",
  "navigation",
  "home",
  "account",
  "mcp-servers",
  "namespaces",
  "endpoints",
  "api-keys",
  "settings",
  "search",
  "inspector",
  "logs",
  "audit-logs",
  "validation",
  "admin",
  "access",
  "updates",
  "usage",
  "templates",
] as const;

export type Translations = Record<
  (typeof NAMESPACES)[number],
  Record<string, TranslationValue>
>;

export const isSupportedLocale = (
  value: string | undefined,
): value is SupportedLocale =>
  SUPPORTED_LOCALES.some((locale) => locale === value);

/** The language in the address of a page: "/fr/usage". */
export function localeOf(pathname: string): SupportedLocale {
  const segment = pathname.split("/")[1];
  return isSupportedLocale(segment) ? segment : "en";
}

// Utility functions for working with localized paths
export function getPathnameWithoutLocale(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  const firstSegment = segments[0];

  if (SUPPORTED_LOCALES.includes(firstSegment as SupportedLocale)) {
    return "/" + segments.slice(1).join("/");
  }

  return pathname;
}

/**
 * Always with the language: without it, the middleware would send people to
 * the one of their browser rather than the one they are reading.
 */
export function getLocalizedPath(
  pathname: string,
  locale: SupportedLocale,
): string {
  // "/fr?tab=1" is the home page too
  const end = pathname.search(/[?#]/);
  const path = getPathnameWithoutLocale(
    end === -1 ? pathname : pathname.slice(0, end),
  );
  const rest = end === -1 ? "" : pathname.slice(end);
  return `/${locale}${path === "/" ? "" : path}${rest}`;
}

async function loadNamespace(
  locale: SupportedLocale,
  namespace: string,
): Promise<Record<string, TranslationValue>> {
  const file = await import(`../public/locales/${locale}/${namespace}.json`);
  return file.default;
}

/** The texts of a language, in English where they are not translated. */
export async function loadTranslations(
  locale: SupportedLocale,
): Promise<Translations> {
  const entries = await Promise.all(
    NAMESPACES.map(async (namespace) => {
      const english = await loadNamespace("en", namespace);
      if (locale === "en") return [namespace, english];
      const localized = await loadNamespace(locale, namespace);
      return [namespace, withFallback(english, localized)];
    }),
  );
  return Object.fromEntries(entries);
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Deep merge of a localized dictionary over its English fallback. */
function withFallback(
  fallback: Record<string, TranslationValue>,
  localized: Record<string, TranslationValue>,
): Record<string, TranslationValue> {
  const result: Record<string, TranslationValue> = { ...fallback };
  for (const [key, value] of Object.entries(localized)) {
    if (UNSAFE_KEYS.has(key)) continue;
    const base = Object.hasOwn(fallback, key) ? fallback[key] : undefined;
    result[key] =
      value && typeof value === "object" && base && typeof base === "object"
        ? withFallback(base, value)
        : value;
  }
  return result;
}

const pluralRules = new Map<string, Intl.PluralRules>();

function pluralCategory(locale: string, count: number): string {
  let rules = pluralRules.get(locale);
  if (!rules) {
    try {
      rules = new Intl.PluralRules(locale);
    } catch {
      rules = new Intl.PluralRules("en");
    }
    pluralRules.set(locale, rules);
  }
  return rules.select(count);
}

// Helper function to get nested translation value
export function getTranslation(
  dictionary: Translations,
  key: string,
  params?: Record<string, string | number>,
  locale: string = "en",
): string {
  const parts = key.split(":");
  let value: unknown = dictionary;

  // First, navigate to the correct namespace (before the colon)
  if (parts.length > 1) {
    const namespace = parts[0]!;
    if (value && typeof value === "object" && Object.hasOwn(value, namespace)) {
      value = (value as Record<string, unknown>)[namespace];
    } else {
      return key; // Return the key if namespace not found
    }

    // Then navigate through the nested structure using dots
    const nestedKeys = parts[1]!.split(".");
    for (const k of nestedKeys) {
      if (value && typeof value === "object" && Object.hasOwn(value, k)) {
        // Read-only walk through own properties: no pollution.
        // nosemgrep: javascript.lang.security.audit.prototype-pollution.prototype-pollution-loop.prototype-pollution-loop
        value = (value as Record<string, unknown>)[k];
      } else {
        return key; // Return the key if translation not found
      }
    }
  } else {
    // Handle keys without namespace (legacy support)
    const keys = key.split(".");
    for (const k of keys) {
      if (value && typeof value === "object" && Object.hasOwn(value, k)) {
        // Read-only walk through own properties: no pollution.
        // nosemgrep: javascript.lang.security.audit.prototype-pollution.prototype-pollution-loop.prototype-pollution-loop
        value = (value as Record<string, unknown>)[k];
      } else {
        return key; // Return the key if translation not found
      }
    }
  }

  // Plural forms ({ "one": "...", "other": "..." }, optionally "zero",
  // "few", "many") selected by params.count with the locale's plural rules:
  // French uses "one" for 0 and 1, English only for 1.
  if (
    value &&
    typeof value === "object" &&
    Object.hasOwn(value, "other") &&
    typeof params?.count === "number"
  ) {
    const forms = value as Record<string, unknown>;
    const category = pluralCategory(locale, params.count);
    value = Object.hasOwn(forms, category) ? forms[category] : forms.other;
  }

  if (typeof value !== "string") {
    return key; // Return the key if the final value is not a string
  }

  // Simple parameter interpolation
  if (params) {
    return value.replace(/\{\{(\w+)\}\}/g, (match, paramKey) => {
      // An empty string is a value (e.g. `plural: ""`); only missing
      // parameters leave the placeholder visible.
      const param = Object.hasOwn(params, paramKey)
        ? params[paramKey]
        : undefined;
      return param === undefined || param === null ? match : String(param);
    });
  }

  return value;
}

// Supported key formats:
// - "namespace:key" - simple namespace with key
// - "namespace:nested.key" - namespace with nested key using dots
// - "namespace:deeply.nested.key.path" - namespace with deeply nested key path
// - "key" - legacy format without namespace (uses dots for nesting)
// Example: "search:dialog.form.ownership.private" will access dictionary.search.dialog.form.ownership.private
