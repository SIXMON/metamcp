import type {
  AccessPrincipal,
  DatabaseMcpServer,
  ServerLeftOut,
  TemplateConfig,
} from "@repo/zod-types";
import { placeholdersIn } from "@repo/zod-types";

import {
  mcpServersRepository,
  oauthSessionsRepository,
} from "../../db/repositories";
import { mcpServerUpdatesRepository } from "../../db/repositories/mcp-server-updates.repo";
import {
  type ServerTemplateRow,
  serverTemplatesRepository,
} from "../../db/repositories/server-templates.repo";
import { hasCapability } from "../access/policy";
import { applyServerConfiguration } from "../metamcp/server-changed";
import {
  changedFields,
  fillText,
  renderTemplate,
  type Values,
  valuesFor,
} from "./template-config";

/** Its owner, or the administrators for the organisation's. */
export const canManageTemplate = (
  principal: AccessPrincipal,
  template: Pick<ServerTemplateRow, "user_id">,
): boolean =>
  template.user_id === null
    ? principal.isAdmin
    : template.user_id === principal.userId;

export const canSeeTemplate = (
  principal: AccessPrincipal,
  template: Pick<ServerTemplateRow, "user_id">,
): boolean =>
  template.user_id === null || template.user_id === principal.userId;

/**
 * Whether someone may add servers from a template. An administrator chose
 * what the organisation's templates run: adding a STDIO server from one does
 * not take the permission to run commands of one's own.
 */
export const canUseTemplate = (
  principal: AccessPrincipal,
  template: Pick<ServerTemplateRow, "user_id" | "type">,
): boolean =>
  canSeeTemplate(principal, template) &&
  hasCapability(principal, "mcp_servers.create") &&
  (template.type !== "STDIO" ||
    template.user_id === null ||
    hasCapability(principal, "mcp_servers.create_stdio"));

/**
 * A server follows a template of its owner or of the organisation: with the
 * template of someone else, that person would choose what it runs.
 */
export const canBeFollowedBy = (
  template: Pick<ServerTemplateRow, "user_id">,
  ownerId: string | null,
): boolean => template.user_id === null || template.user_id === ownerId;

/**
 * Why the values of someone who may not run commands are refused: values
 * fill in the command of an administrator, they do not extend it. What the
 * values make together counts, not each of them on its own.
 */
export function refusedValues(
  principal: AccessPrincipal,
  template: Pick<ServerTemplateRow, "type" | "args" | "env">,
  values: Values,
): string | null {
  if (
    template.type !== "STDIO" ||
    hasCapability(principal, "mcp_servers.create_stdio")
  ) {
    return null;
  }
  // As resolveEnvVariables reads them
  const readsHost = Object.entries(template.env).find(([, text]) => {
    const value = fillText(text, values);
    return value !== text && value?.startsWith("${") && value.endsWith("}");
  });
  if (readsHost) {
    return `Access denied: ${readsHost[0]} would read the environment of the MetaMCP host with \${...}, which requires the "STDIO servers" permission.`;
  }
  const isOption = (text: string | undefined) => /^\s*-/.test(text ?? "");
  const option = template.args.find(
    (arg) => !isOption(arg) && isOption(fillText(arg, values)),
  );
  return option === undefined
    ? null
    : `Access denied: ${placeholdersIn(option).join(", ")} cannot start with "-", which adds an option to the command.`;
}

export function originOf(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

export interface AppliedTemplate {
  /** The servers that changed, before and after. */
  changed: { before: DatabaseMcpServer; after: DatabaseMcpServer }[];
  /** Those that could not follow, and keep the configuration they had. */
  leftOut: ServerLeftOut[];
}

/**
 * Makes servers run what their template says with their values, or with the
 * `values` given for them.
 */
export async function applyTemplate(
  template: ServerTemplateRow,
  servers: DatabaseMcpServer[],
  values?: Map<string, Values>,
): Promise<AppliedTemplate> {
  const applied: AppliedTemplate = { changed: [], leftOut: [] };
  for (const { uuid } of servers) {
    // Read again: its values may have changed since, and are written back
    const server = await mcpServersRepository.findByUuid(uuid);
    if (!server) continue;
    const own = values?.get(server.uuid) ?? server.template_values;
    const rendering = renderTemplate(template, own);
    if (!rendering.ok) {
      applied.leftOut.push({
        uuid: server.uuid,
        name: server.name,
        reason: rendering.reason,
      });
      continue;
    }
    const kept = valuesFor(template, own);
    const changes = changedFields(server, rendering.config);
    if (
      changes.length === 0 &&
      server.template_uuid === template.uuid &&
      JSON.stringify(kept) === JSON.stringify(server.template_values)
    ) {
      continue;
    }
    const after = await serverTemplatesRepository.setConfiguration(
      server.uuid,
      {
        ...rendering.config,
        template_uuid: template.uuid,
        template_values: kept,
      },
    );
    // Deleted in the meantime
    if (!after) continue;
    if (changes.length === 0) continue;

    // Tokens never go to another address than the one that issued them
    if (originOf(server.url) !== originOf(after.url)) {
      await oauthSessionsRepository.deleteByMcpServerUuid(server.uuid);
    }
    await applyServerConfiguration(after, { resetErrors: true });
    applied.changed.push({ before: server, after });
  }
  return applied;
}

export const configOf = (source: TemplateConfig): TemplateConfig => ({
  type: source.type,
  command: source.command,
  args: source.args,
  env: source.env,
  url: source.url,
  bearerToken: source.bearerToken,
  headers: source.headers,
  forward_headers: source.forward_headers,
});

/**
 * The servers of a template are updated together, so they share one update
 * policy: that of those which followed it before `newcomers`.
 */
export async function shareUpdatePolicy(
  templateUuid: string,
  newcomers: string[],
): Promise<void> {
  const servers = await serverTemplatesRepository.findServers([templateUuid]);
  const rows = await mcpServerUpdatesRepository.findByServerUuids(
    servers.map(({ uuid }) => uuid),
  );
  const policyOf = (uuid: string) => {
    const row = rows.get(uuid);
    return {
      policy: row?.policy ?? ("notify" as const),
      auto_level: row?.auto_level ?? ("minor" as const),
      skipped_version: row?.skipped_version ?? null,
    };
  };
  const followers = servers.filter(({ uuid }) => !newcomers.includes(uuid));
  const policies = (followers.length > 0 ? followers : servers).map(
    ({ uuid }) => policyOf(uuid),
  );
  const agreed = policies.every(
    (policy) => JSON.stringify(policy) === JSON.stringify(policies[0]),
  );
  // Several servers brought together that did not agree: nothing automatic
  const shared = agreed
    ? policies[0]
    : { ...policyOf(""), policy: "notify" as const };
  for (const { uuid } of servers) {
    if (JSON.stringify(policyOf(uuid)) !== JSON.stringify(shared)) {
      await mcpServerUpdatesRepository.save(uuid, shared);
    }
  }
}
