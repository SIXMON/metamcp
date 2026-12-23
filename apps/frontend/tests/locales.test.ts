import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { SUPPORTED_LOCALES } from "../lib/i18n";

const ROOT = path.resolve(__dirname, "../public/locales");
/** The other languages show English where a text is not translated yet. */
const COMPLETE = ["fr"];
/** Languages do not have the same plural forms. */
const PLURAL = /[._](zero|one|two|few|many|other)$/;

/** Texts by key, with the names of the values they are filled with. */
type Texts = Map<string, Set<string>>;

const files = (language: string) =>
  fs
    .readdirSync(path.join(ROOT, language))
    .filter((name) => name.endsWith(".json"));

function texts(language: string, file: string): Texts {
  const found: Texts = new Map();
  const visit = (value: unknown, key: string) => {
    if (typeof value !== "string") {
      for (const [name, child] of Object.entries(value as object)) {
        visit(child, key ? `${key}.${name}` : name);
      }
      return;
    }
    const name = key.replace(PLURAL, "");
    const values = found.get(name) ?? new Set<string>();
    for (const [, placeholder] of value.matchAll(/\{\{\s*([\w.]+)/g)) {
      // The "s" of English plurals
      if (placeholder !== "plural") values.add(placeholder!);
    }
    found.set(name, values);
  };
  visit(
    JSON.parse(fs.readFileSync(path.join(ROOT, language, file), "utf8")),
    "",
  );
  return found;
}

describe.each(SUPPORTED_LOCALES.filter((locale) => locale !== "en"))(
  "texts in %s",
  (language) => {
    it.each(files(language))("match the English ones in %s", (file) => {
      const english = texts("en", file);
      const translated = texts(language, file);

      expect([...translated.keys()].filter((key) => !english.has(key))).toEqual(
        [],
      );
      for (const [key, values] of translated) {
        expect([...values].sort(), key).toEqual([...english.get(key)!].sort());
      }
    });

    it.runIf(COMPLETE.includes(language))("are all translated", () => {
      expect(files(language)).toEqual(files("en"));
      for (const file of files("en")) {
        const translated = texts(language, file);
        expect(
          [...texts("en", file).keys()].filter((key) => !translated.has(key)),
          file,
        ).toEqual([]);
      }
    });
  },
);
