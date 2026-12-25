import fs from "node:fs";
import path from "node:path";

import { CapabilityEnum } from "@repo/zod-types";
import { describe, expect, it } from "vitest";

import { SUPPORTED_LOCALES } from "../lib/i18n";

const ROOT = path.resolve(__dirname, "../public/locales");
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
        // Read as two levels: the text would never be found
        expect(name, `${file} in ${language}`).not.toContain(".");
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

    it("are all translated", () => {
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

/** Written like keys, but names of permissions and files. */
const NOT_KEYS = new Set<string>([...CapabilityEnum.options, "auth.js"]);

/** `t("ns:key")` in the code, without the keys built from a variable. */
function usedKeys(): Map<string, string> {
  const root = path.resolve(__dirname, "..");
  const names = files("en").map((file) => file.replace(".json", ""));
  const pattern = new RegExp(
    `["\`]((?:${names.join("|")})[:.][A-Za-z][\\w.-]*)["\`]`,
    "g",
  );
  const used = new Map<string, string>();
  for (const folder of ["app", "components", "hooks", "lib"]) {
    for (const file of fs.readdirSync(path.join(root, folder), {
      recursive: true,
      encoding: "utf8",
    })) {
      if (!/(?<!\.test)\.tsx?$/.test(file)) continue;
      const source = fs.readFileSync(path.join(root, folder, file), "utf8");
      for (const [, key] of source.matchAll(pattern)) {
        if (!NOT_KEYS.has(key!)) used.set(key!, file);
      }
    }
  }
  return used;
}

it("exist for every key the code uses", () => {
  const missing = [...usedKeys()].filter(([used]) => {
    const [, name, key] = /^([\w-]+)[:.](.+)$/.exec(used)!;
    return !texts("en", `${name}.json`).has(key!);
  });
  expect(missing).toEqual([]);
});
