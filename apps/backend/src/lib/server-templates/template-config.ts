import {
  looksSecret,
  placeholdersIn,
  replacePlaceholders,
  type TemplateConfig,
  type TemplateVariable,
  templateVariableNames,
} from "@repo/zod-types";

import { parseServerLaunch } from "../mcp-updates/package-launch";
import { compareVersions } from "../mcp-updates/versions";

/**
 * From a template and the values of a server to its configuration, and back:
 * a template can be made out of servers that already exist.
 */

/** Something the user can act on. */
export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateError";
  }
}

export type Values = Record<string, string>;
type Template = TemplateConfig & { variables: TemplateVariable[] };

export type Rendering =
  | { ok: true; config: TemplateConfig }
  | { ok: false; missing: string[]; reason: string };

/** What is known of each value, for exactly those the template asks for. */
export function completeVariables(
  config: TemplateConfig,
  described: TemplateVariable[],
): TemplateVariable[] {
  const known = new Map(
    described.map((variable) => [variable.name, variable] as const),
  );
  return templateVariableNames(config).map(
    (name) =>
      known.get(name) ?? {
        name,
        description: "",
        secret: looksSecret(name),
        optional: false,
      },
  );
}

/** Only the values the template asks for, blank ones left out. */
export function valuesFor(template: Template, values: Values): Values {
  return Object.fromEntries(
    template.variables.flatMap(({ name }) => {
      const value = Object.hasOwn(values, name) ? values[name] : "";
      return value.trim() === "" ? [] : [[name, value]];
    }),
  );
}

export function missingValues(template: Template, values: Values): string[] {
  const given = valuesFor(template, values);
  return template.variables
    .filter(({ name, optional }) => !optional && !Object.hasOwn(given, name))
    .map(({ name }) => name);
}

/**
 * `text` with its values. What is only made of values that were left empty is
 * left out: undefined.
 */
export function fillText(text: string, given: Values): string | undefined {
  const names = placeholdersIn(text);
  if (names.length > 0 && !names.some((name) => Object.hasOwn(given, name))) {
    return undefined;
  }
  return replacePlaceholders(text, (name) =>
    Object.hasOwn(given, name) ? given[name] : "",
  );
}

export function renderTemplate(template: Template, values: Values): Rendering {
  const missing = missingValues(template, values);
  if (missing.length > 0) {
    return {
      ok: false,
      missing,
      reason: `Values are missing: ${missing.join(", ")}.`,
    };
  }

  const given = valuesFor(template, values);
  const fill = (text: string) => fillText(text, given);
  const fillMap = (map: Values): Values =>
    Object.fromEntries(
      Object.entries(map).flatMap(([name, text]) => {
        const value = fill(text);
        return value === undefined ? [] : [[name, value]];
      }),
    );

  const stdio = template.type === "STDIO";
  const url = stdio ? null : (fill(template.url ?? "") ?? "").trim();
  if (url !== null && !isHttpUrl(url)) {
    return {
      ok: false,
      missing: [],
      reason: "The address made with these values is not valid.",
    };
  }
  return {
    ok: true,
    config: {
      type: template.type,
      command: stdio ? template.command : null,
      args: stdio
        ? template.args.flatMap((arg) => {
            const value = fill(arg);
            return value === undefined ? [] : [value];
          })
        : [],
      env: stdio ? fillMap(template.env) : {},
      url,
      bearerToken: stdio ? null : (fill(template.bearerToken ?? "") ?? null),
      headers: stdio ? {} : fillMap(template.headers),
      forward_headers: stdio ? {} : template.forward_headers,
    },
  };
}

function isHttpUrl(url: string): boolean {
  try {
    return /^https?:$/.test(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** The names of what differs between two configurations, never the values. */
export function changedFields(
  before: TemplateConfig,
  after: TemplateConfig,
): string[] {
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a || null) === JSON.stringify(b || null);
  const fields: string[] = [];
  for (const field of [
    "type",
    "command",
    "args",
    "url",
    "bearerToken",
  ] as const) {
    if (!same(before[field], after[field])) fields.push(field);
  }
  for (const map of ["env", "headers", "forward_headers"] as const) {
    const names = new Set([
      ...Object.keys(before[map]),
      ...Object.keys(after[map]),
    ]);
    for (const name of names) {
      if (before[map][name] !== after[map][name]) fields.push(`${map}.${name}`);
    }
  }
  return fields;
}

/** The values that make `pattern` read as `text`, if there are any. */
function matchPattern(pattern: string, text: string): [string, string][] {
  const names = placeholdersIn(pattern);
  const [start, ...rest] = replacePlaceholders(pattern, () => "\0").split("\0");
  if (names.length === 0 || !text.startsWith(start)) return [];

  const values: [string, string][] = [];
  let position = start.length;
  for (const [index, literal] of rest.entries()) {
    const last = index === rest.length - 1;
    const end = last
      ? text.length - literal.length
      : literal === ""
        ? position
        : text.indexOf(literal, position);
    if (end < position || !text.startsWith(literal, end)) return [];
    values.push([names[index], text.slice(position, end)]);
    position = end + literal.length;
  }
  return values;
}

/**
 * The values with which an existing server follows a template. What the
 * server has of its own beyond them gives way to the template.
 */
export function extractValues(
  template: Template,
  server: TemplateConfig,
): Values {
  if (
    server.type !== template.type ||
    (server.command ?? "") !== (template.command ?? "")
  ) {
    throw new TemplateError(
      "It is not started or reached in the same way as the template.",
    );
  }
  if (server.args.length !== template.args.length) {
    throw new TemplateError(
      "It does not have the same number of arguments as the template.",
    );
  }
  const pairs: [pattern: string, text: string | null | undefined][] = [
    ...template.args.map(
      (pattern, index) => [pattern, server.args[index]] as [string, string],
    ),
    [template.url ?? "", server.url],
    [template.bearerToken ?? "", server.bearerToken],
  ];
  for (const map of ["env", "headers"] as const) {
    for (const [name, pattern] of Object.entries(template[map])) {
      pairs.push([pattern, server[map][name]]);
    }
  }
  const values = new Map<string, string>();
  for (const [pattern, text] of pairs) {
    if (text === null || text === undefined) continue;
    for (const [name, value] of matchPattern(pattern, text)) {
      if (!values.has(name)) values.set(name, value);
    }
  }
  return valuesFor(template, Object.fromEntries(values));
}

const VARIABLE_REFERENCE = /^\$\{[^}]*\}$/;
const URL_WITH_CREDENTIALS = /^[a-z][a-z0-9+.-]*:\/\/[^/\s]*:[^/\s]*@/i;
const HTTP_URL = /^https?:\/\//i;

const variableName = (label: string): string => {
  const name = label
    .replace(/^-+/, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  return /^[A-Z]/.test(name) ? name : `VALUE_${name}`;
};

/**
 * What `servers` have in common, as a template: what differs between them,
 * and what looks like a credential, becomes a value to fill in.
 */
export function deriveTemplate(servers: TemplateConfig[]): Template {
  const [first] = servers;
  if (
    servers.some(
      (server) =>
        server.type !== first.type ||
        (server.command ?? "") !== (first.command ?? ""),
    )
  ) {
    throw new TemplateError(
      "These servers are not started or reached in the same way.",
    );
  }
  const aligned = alignVersions(servers);
  if (aligned.some((server) => server.args.length !== first.args.length)) {
    throw new TemplateError(
      "These servers do not have the same number of arguments.",
    );
  }

  const variables = new Map<
    string,
    { variable: TemplateVariable; texts: (string | null)[] }
  >();
  const ask = (label: string, texts: (string | null)[]): string => {
    const base = variableName(label);
    for (let attempt = 1; ; attempt++) {
      const name = attempt === 1 ? base : `${base}_${attempt}`;
      const taken = variables.get(name);
      if (taken && JSON.stringify(taken.texts) !== JSON.stringify(texts)) {
        continue;
      }
      variables.set(name, {
        texts,
        variable: {
          name,
          description: "",
          secret:
            looksSecret(name) ||
            texts.some((text) => URL_WITH_CREDENTIALS.test(text ?? "")),
          optional: texts.some((text) => text === null || text.trim() === ""),
        },
      });
      return `{{${name}}}`;
    }
  };
  const merge = (label: string, texts: (string | null)[]): string => {
    const [text] = texts;
    if (texts.some((candidate) => placeholdersIn(candidate ?? "").length > 0)) {
      throw new TemplateError(
        "The configuration of these servers already contains {{...}}, which marks the values of a template.",
      );
    }
    const alike = texts.every((candidate) => candidate === text);
    const toAsk =
      text === null ||
      (!VARIABLE_REFERENCE.test(text) &&
        (looksSecret(variableName(label)) ||
          URL_WITH_CREDENTIALS.test(text) ||
          (servers.length === 1 && HTTP_URL.test(text))));
    return alike && !toAsk ? (text ?? "") : ask(label, texts);
  };
  const mergeMaps = (map: "env" | "headers"): Values => {
    const names = new Set(
      aligned.flatMap((server) => Object.keys(server[map])),
    );
    return Object.fromEntries(
      [...names].map((name) => [
        name,
        merge(
          name,
          aligned.map((server) => server[map][name] ?? null),
        ),
      ]),
    );
  };

  const args = first.args.map((_arg, index) => {
    const texts = aligned.map((server) => server.args[index]);
    // --url=https://a and --url=https://b: only the address is asked for
    const flag = /^--?[A-Za-z][\w.-]*=/.exec(texts[0])?.[0];
    if (flag && texts.every((text) => text.startsWith(flag))) {
      return (
        flag +
        merge(
          flag.slice(0, -1),
          texts.map((text) => text.slice(flag.length)),
        )
      );
    }
    const before = index > 0 ? first.args[index - 1] : "";
    const named =
      /^--?[A-Za-z][\w.-]*$/.test(before) && !texts[0].startsWith("-");
    return merge(named ? before : `ARG_${index + 1}`, texts);
  });

  const config: TemplateConfig = {
    type: first.type,
    command: first.command,
    args,
    env: mergeMaps("env"),
    url:
      first.type === "STDIO"
        ? null
        : merge(
            "URL",
            aligned.map((server) => server.url),
          ),
    bearerToken: aligned.some((server) => server.bearerToken)
      ? merge(
          "TOKEN",
          aligned.map((server) => server.bearerToken || null),
        )
      : null,
    headers: mergeMaps("headers"),
    forward_headers: Object.assign(
      {},
      ...aligned.map((server) => server.forward_headers).reverse(),
    ),
  };
  return {
    ...config,
    variables: completeVariables(
      config,
      [...variables.values()].map(({ variable }) => variable),
    ),
  };
}

/** The same package in several versions: the newest one stands for all. */
function alignVersions(servers: TemplateConfig[]): TemplateConfig[] {
  const launches = servers.map((server) => parseServerLaunch(server));
  const [first] = launches;
  if (!first.tracked) return servers;
  const packages = launches.flatMap((launch) =>
    launch.tracked ? [launch] : [],
  );
  if (
    packages.length !== servers.length ||
    packages.some(
      ({ registry, name }) =>
        registry !== first.registry || name !== first.name,
    )
  ) {
    throw new TemplateError("These servers do not start the same package.");
  }
  const selectors = new Set(packages.map(({ selector }) => selector));
  if (selectors.size === 1) return servers;
  const newest = packages
    .flatMap(({ version }) => (version ? [version] : []))
    .sort((a, b) => compareVersions(first.registry, b, a))[0];
  if (!newest) return servers;
  return servers.map((server, index) => ({
    ...server,
    args: packages[index].withVersion(newest),
  }));
}
