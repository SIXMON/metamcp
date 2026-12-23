import type {
  AccessPrincipal,
  AttachServersRequest,
  CreateServerTemplateRequest,
  DatabaseMcpServer,
  DraftServerTemplateRequest,
  DraftServerTemplateResponse,
  SaveServerTemplateResponse,
  ServerLeftOut,
  ServerTemplate,
  ServerTemplateActionResponse,
  ServerTemplateInput,
  UpdateServerTemplateRequest,
} from "@repo/zod-types";
import { TRPCError } from "@trpc/server";

import { mcpServersRepository } from "../db/repositories";
import {
  type ServerTemplateRow,
  serverTemplatesRepository,
} from "../db/repositories/server-templates.repo";
import { accessService } from "../lib/access/access.service";
import { loadOwners } from "../lib/access/owners";
import { hasCapability } from "../lib/access/policy";
import { hasLevel, notFoundMessage } from "../lib/access/resource-guards";
import { activityLog } from "../lib/activity/activity-log.service";
import { mcpUpdates } from "../lib/mcp-updates/update.service";
import {
  type AppliedTemplate,
  applyTemplate,
  canBeFollowedBy,
  canManageTemplate,
  canUseTemplate,
  configOf,
  shareUpdatePolicy,
} from "../lib/server-templates/template.service";
import {
  changedFields,
  completeVariables,
  deriveTemplate,
  extractValues,
  missingValues,
  renderTemplate,
  TemplateError,
  type Values,
} from "../lib/server-templates/template-config";

/** A refusal with a reason to show. */
const refused = (message: string) => ({
  success: false as const,
  message,
  updated: 0,
  leftOut: [],
});

const STDIO_REFUSED =
  'Access denied: a STDIO template chooses a command to run on the MetaMCP host, which requires the "STDIO servers" permission. Ask an administrator.';

const templateTarget = (template: { uuid: string; name: string }) => ({
  type: "server_template",
  id: template.uuid,
  label: template.name,
});

async function templateToManage(
  uuid: string,
  principal: AccessPrincipal,
): Promise<ServerTemplateRow> {
  const template = await serverTemplatesRepository.findByUuid(uuid);
  if (!template || !canManageTemplate(principal, template)) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: notFoundMessage("Server template"),
    });
  }
  return template;
}

/** Why the caller may not write this template; null when they may. */
const refusedTemplate = (
  principal: AccessPrincipal,
  types: string[],
): string | null => {
  if (!hasCapability(principal, "mcp_servers.create")) {
    return "Access denied: your role does not allow adding MCP servers.";
  }
  return types.includes("STDIO") &&
    !hasCapability(principal, "mcp_servers.create_stdio")
    ? STDIO_REFUSED
    : null;
};

/** What the type of server has no use for is not kept. */
function toRow(input: ServerTemplateInput) {
  const stdio = input.type === "STDIO";
  const config = {
    type: input.type,
    command: stdio ? (input.command?.trim() ?? null) : null,
    args: stdio ? input.args : [],
    env: stdio ? input.env : {},
    url: stdio ? null : (input.url?.trim() ?? null),
    bearerToken: stdio ? null : input.bearerToken || null,
    headers: stdio ? {} : input.headers,
    forward_headers: stdio ? {} : input.forward_headers,
  };
  return {
    ...config,
    name: input.name,
    description: input.description || null,
    variables: completeVariables(config, input.variables),
  };
}

/** Those of the servers that the caller can change, the others left out. */
async function serversToChange(
  principal: AccessPrincipal,
  uuids: string[],
): Promise<DatabaseMcpServer[]> {
  const servers = (
    await Promise.all(
      [...new Set(uuids)].map((uuid) => mcpServersRepository.findByUuid(uuid)),
    )
  ).filter((server) => server !== undefined);
  const access = await accessService.resolveAccess(
    principal,
    "mcp_server",
    servers,
  );
  return servers.filter((server) => hasLevel(access.get(server.uuid), "edit"));
}

const namesExcept = (
  servers: DatabaseMcpServer[],
  leftOut: ServerLeftOut[],
): string[] =>
  servers
    .filter(({ uuid }) => !leftOut.some((server) => server.uuid === uuid))
    .map(({ name }) => name);

function followUp(applied: AppliedTemplate): void {
  for (const { after } of applied.changed) mcpUpdates.checkInBackground(after);
}

/** Makes existing servers follow a template, with the values they have. */
async function attachServers(
  template: ServerTemplateRow,
  servers: DatabaseMcpServer[],
): Promise<AppliedTemplate> {
  const values = new Map<string, Values>();
  const leftOut: ServerLeftOut[] = [];
  for (const server of servers) {
    if (server.template_uuid) {
      leftOut.push({
        uuid: server.uuid,
        name: server.name,
        reason: "It already follows a template.",
      });
      continue;
    }
    if (!canBeFollowedBy(template, server.user_id)) {
      leftOut.push({
        uuid: server.uuid,
        name: server.name,
        reason: "It does not have the same owner as the template.",
      });
      continue;
    }
    try {
      values.set(server.uuid, extractValues(template, server));
    } catch (error) {
      if (!(error instanceof TemplateError)) throw error;
      leftOut.push({
        uuid: server.uuid,
        name: server.name,
        reason: error.message,
      });
    }
  }
  const applied = await applyTemplate(
    template,
    servers.filter(({ uuid }) => values.has(uuid)),
    values,
  );
  await shareUpdatePolicy(template.uuid, [...values.keys()]);
  followUp(applied);
  return { ...applied, leftOut: [...leftOut, ...applied.leftOut] };
}

export const serverTemplatesImplementations = {
  list: async (principal: AccessPrincipal): Promise<ServerTemplate[]> => {
    const templates = await serverTemplatesRepository.findVisible(
      principal.userId,
    );
    const servers = await serverTemplatesRepository.findServers(
      templates.map(({ uuid }) => uuid),
    );
    const [access, owners] = await Promise.all([
      accessService.resolveAccess(principal, "mcp_server", servers),
      loadOwners(templates.map(({ user_id }) => user_id)),
    ]);
    return templates.map((template) => {
      const canManage = canManageTemplate(principal, template);
      const followers = servers.filter(
        ({ template_uuid }) => template_uuid === template.uuid,
      );
      return {
        uuid: template.uuid,
        name: template.name,
        description: template.description,
        type: template.type,
        command: template.command,
        variables: template.variables,
        config: canManage ? configOf(template) : null,
        canManage,
        canUse: canUseTemplate(principal, template),
        owner: template.user_id ? (owners.get(template.user_id) ?? null) : null,
        servers: followers
          .filter(({ uuid }) => access.get(uuid))
          .map((server) => ({
            uuid: server.uuid,
            name: server.name,
            missing: missingValues(template, server.template_values),
          })),
        serverCount: followers.length,
        created_at: template.created_at,
        updated_at: template.updated_at,
      };
    });
  },

  draft: async (
    input: DraftServerTemplateRequest,
    principal: AccessPrincipal,
  ): Promise<DraftServerTemplateResponse> => {
    const servers = await serversToChange(principal, input.serverUuids);
    if (servers.length === 0) return refused(notFoundMessage("MCP server"));
    try {
      const derived = deriveTemplate(servers);
      return {
        success: true,
        template: {
          ...derived,
          name: commonName(servers.map(({ name }) => name)),
          description: servers.every(
            ({ description }) => description === servers[0].description,
          )
            ? servers[0].description
            : null,
        },
        servers: servers.map((server) => {
          const rendering = renderTemplate(
            derived,
            extractValues(derived, server),
          );
          return {
            uuid: server.uuid,
            name: server.name,
            changes: rendering.ok
              ? changedFields(server, rendering.config)
              : [],
          };
        }),
      };
    } catch (error) {
      if (error instanceof TemplateError) return refused(error.message);
      throw error;
    }
  },

  create: async (
    input: CreateServerTemplateRequest,
    principal: AccessPrincipal,
  ): Promise<SaveServerTemplateResponse> => {
    const denied = refusedTemplate(principal, [input.template.type]);
    if (denied) return refused(denied);
    if (input.organisation && !principal.isAdmin) {
      return refused(
        "Access denied: only administrators can make templates for the organisation.",
      );
    }
    const servers = await serversToChange(principal, input.serverUuids);
    const template = await serverTemplatesRepository.create({
      ...toRow(input.template),
      user_id: input.organisation ? null : principal.userId,
    });
    const { changed, leftOut } = await attachServers(template, servers);
    await activityLog.record({
      actor: principal,
      action: "server_template.created",
      target: templateTarget(template),
      details: {
        type: template.type,
        owner: input.organisation ? "organisation" : "user",
        servers: namesExcept(servers, leftOut),
      },
    });
    return {
      success: true,
      uuid: template.uuid,
      updated: changed.length,
      leftOut,
    };
  },

  update: async (
    input: UpdateServerTemplateRequest,
    principal: AccessPrincipal,
  ): Promise<SaveServerTemplateResponse> => {
    const before = await templateToManage(input.uuid, principal);
    const denied = refusedTemplate(principal, [
      before.type,
      input.template.type,
    ]);
    if (denied) return refused(denied);

    const template = await serverTemplatesRepository.update(
      input.uuid,
      toRow(input.template),
    );
    if (!template) return refused(notFoundMessage("Server template"));

    const applied = await applyTemplate(
      template,
      await serverTemplatesRepository.findServers([template.uuid]),
    );
    followUp(applied);
    await activityLog.record({
      actor: principal,
      action: "server_template.updated",
      target: templateTarget(template),
      details: {
        changedFields: [
          ...(["name", "description", "variables"] as const).filter(
            (field) =>
              JSON.stringify(before[field]) !== JSON.stringify(template[field]),
          ),
          ...changedFields(before, template),
        ],
        updatedServers: applied.changed.map(({ after }) => after.name),
      },
    });
    return {
      success: true,
      uuid: template.uuid,
      updated: applied.changed.length,
      leftOut: applied.leftOut,
    };
  },

  attach: async (
    input: AttachServersRequest,
    principal: AccessPrincipal,
  ): Promise<SaveServerTemplateResponse> => {
    const template = await templateToManage(input.uuid, principal);
    const denied = refusedTemplate(principal, [template.type]);
    if (denied) return refused(denied);
    const servers = await serversToChange(principal, input.serverUuids);
    if (servers.length === 0) return refused(notFoundMessage("MCP server"));

    const { changed, leftOut } = await attachServers(template, servers);
    await activityLog.record({
      actor: principal,
      action: "server_template.updated",
      target: templateTarget(template),
      details: {
        attachedServers: namesExcept(servers, leftOut),
      },
    });
    return {
      success: true,
      uuid: template.uuid,
      updated: changed.length,
      leftOut,
    };
  },

  detach: async (
    input: { uuid: string },
    principal: AccessPrincipal,
  ): Promise<ServerTemplateActionResponse> => {
    const [server] = await serversToChange(principal, [input.uuid]);
    if (!server) {
      return { success: false, message: notFoundMessage("MCP server") };
    }
    if (!server.template_uuid) return { success: true };
    await mcpServersRepository.update({
      uuid: server.uuid,
      template_uuid: null,
      template_values: {},
    });
    await activityLog.record({
      actor: principal,
      action: "mcp_server.updated",
      target: { type: "mcp_server", id: server.uuid, label: server.name },
      details: { changedFields: ["template"] },
    });
    return { success: true };
  },

  delete: async (
    input: { uuid: string },
    principal: AccessPrincipal,
  ): Promise<ServerTemplateActionResponse> => {
    const template = await templateToManage(input.uuid, principal);
    await serverTemplatesRepository.delete(template.uuid);
    await activityLog.record({
      actor: principal,
      action: "server_template.deleted",
      target: templateTarget(template),
      details: { type: template.type },
    });
    return { success: true };
  },
};

/** "grafana" for grafana-home and grafana-work. */
function commonName(names: string[]): string {
  const [first] = names;
  if (names.length === 1) return first;
  const parts = names.map((name) => name.split(/[-_]/));
  const shared = parts[0].filter((_part, index) =>
    parts.every(
      (other) =>
        other.slice(0, index + 1).join() ===
        parts[0].slice(0, index + 1).join(),
    ),
  );
  return shared.length > 0 ? shared.join("-") : first;
}
