import {
  looksSecret,
  type McpServer,
  McpServerTypeEnum,
  type ServerTemplateInput,
  type TemplateConfig,
  type TemplateVariable,
  templateVariableNames,
} from "@repo/zod-types";

import {
  formatArgs,
  formatForwardHeaders,
  formatKeyValueLines,
  parseArgs,
  parseForwardHeaders,
  parseKeyValueLines,
} from "@/lib/server-config-text";
import type { ServerVersion } from "@/lib/server-versions";
import type { RouterOutputs } from "@/lib/trpc";

export type ServerTemplate =
  RouterOutputs["frontend"]["serverTemplates"]["list"][number];
export type ServerDraft = Extract<
  RouterOutputs["frontend"]["serverTemplates"]["draft"],
  { success: true }
>;

/** A template as it is typed. */
export interface TemplateText {
  name: string;
  description: string;
  type: TemplateConfig["type"];
  command: string;
  args: string;
  env: string;
  url: string;
  bearerToken: string;
  headers: string;
  forwardHeaders: string;
}

export const EMPTY_TEMPLATE: TemplateText = {
  name: "",
  description: "",
  type: McpServerTypeEnum.enum.STDIO,
  command: "",
  args: "",
  env: "",
  url: "",
  bearerToken: "",
  headers: "",
  forwardHeaders: "",
};

export const toText = (
  template: TemplateConfig & { name: string; description: string | null },
): TemplateText => ({
  name: template.name,
  description: template.description ?? "",
  type: template.type,
  command: template.command ?? "",
  args: formatArgs(template.args),
  env: formatKeyValueLines(template.env),
  url: template.url ?? "",
  bearerToken: template.bearerToken ?? "",
  headers: formatKeyValueLines(template.headers),
  forwardHeaders: formatForwardHeaders(template.forward_headers),
});

/** Only what the type of server has: the other fields are not shown. */
export function toConfig(text: TemplateText): TemplateConfig {
  const stdio = text.type === McpServerTypeEnum.enum.STDIO;
  return {
    type: text.type,
    command: stdio ? text.command.trim() : null,
    args: stdio ? parseArgs(text.args) : [],
    env: stdio ? parseKeyValueLines(text.env) : {},
    url: stdio ? null : text.url.trim(),
    bearerToken: stdio ? null : text.bearerToken.trim() || null,
    headers: stdio ? {} : parseKeyValueLines(text.headers),
    forward_headers: stdio ? {} : parseForwardHeaders(text.forwardHeaders),
  };
}

/** The values `config` asks for, with what is already said about them. */
export const variablesOf = (
  config: TemplateConfig,
  described: ReadonlyMap<string, TemplateVariable>,
): TemplateVariable[] =>
  templateVariableNames(config).map(
    (name) =>
      described.get(name) ?? {
        name,
        description: "",
        secret: looksSecret(name),
        optional: false,
      },
  );

export const toInput = (
  text: TemplateText,
  described: ReadonlyMap<string, TemplateVariable>,
): ServerTemplateInput => {
  const config = toConfig(text);
  return {
    ...config,
    name: text.name.trim(),
    description: text.description.trim() || null,
    variables: variablesOf(config, described),
  };
};

/** What a template starts or reaches, one line per piece. */
export const recipeLines = (config: TemplateConfig): string[] =>
  config.type === McpServerTypeEnum.enum.STDIO
    ? [
        [config.command, formatArgs(config.args)].filter(Boolean).join(" "),
        ...formatKeyValueLines(config.env).split("\n").filter(Boolean),
      ]
    : [
        config.url ?? "",
        ...(config.bearerToken
          ? [`Authorization: Bearer ${config.bearerToken}`]
          : []),
        ...Object.entries(config.headers).map(
          ([name, value]) => `${name}: ${value}`,
        ),
      ];

/** Splits a text at its {{NAME}} placeholders. */
export const splitPlaceholders = (
  text: string,
): { text: string; isValue: boolean }[] =>
  text
    .split(/(\{\{\s*[A-Za-z_][A-Za-z0-9_]*\s*\}\})/)
    .map((part, index) => ({
      text: index % 2 ? part.slice(2, -2).trim() : part,
      isValue: index % 2 === 1,
    }))
    .filter((part) => part.text !== "");

/** Whether someone could make a template out of a server. */
export const canBecomeTemplate = (server: McpServer): boolean =>
  !server.template &&
  (server.access?.level === "edit" || server.access?.level === "manage");

/**
 * Servers that run the same package, each on its own: a template would keep
 * them together. Largest groups first.
 */
export function similarServers(
  servers: McpServer[],
  versions: ServerVersion[],
): { packageName: string; servers: McpServer[] }[] {
  const packages = new Map(
    versions.map((version) => [version.serverUuid, version.packageName]),
  );
  const groups = new Map<
    string,
    { packageName: string; servers: McpServer[] }
  >();
  for (const server of servers) {
    const packageName = packages.get(server.uuid);
    if (!packageName || !canBecomeTemplate(server)) continue;
    // Other owners cannot follow the same personal template
    const key = JSON.stringify([
      packageName,
      server.command,
      server.args.length,
      server.user_id,
    ]);
    const group = groups.get(key) ?? { packageName, servers: [] };
    group.servers.push(server);
    groups.set(key, group);
  }
  return [...groups.values()]
    .filter((group) => group.servers.length > 1)
    .sort((a, b) => b.servers.length - a.servers.length);
}
