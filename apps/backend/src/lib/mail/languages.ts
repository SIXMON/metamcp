/** The languages of the web app, which mails are written in too. */
export const LANGUAGES = ["en", "fr", "es", "pt", "ko", "zh"] as const;
export type Language = (typeof LANGUAGES)[number];

export const languageFrom = (value: string | null | undefined): Language =>
  LANGUAGES.find((language) => language === value) ?? "en";
