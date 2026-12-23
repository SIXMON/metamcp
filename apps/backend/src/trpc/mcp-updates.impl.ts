import type {
  AccessPrincipal,
  CheckUpdatesResponse,
  DatabaseMcpServer,
  McpServerVersion,
  McpServerVersionDetails,
  McpUpdateResult,
  PackageRelease,
  ResourceAccess,
  ServerVersionTarget,
  SetUpdatePolicyRequest,
  UpdateServerVersionRequest,
  UpdateSettings,
} from "@repo/zod-types";
import { TRPCError } from "@trpc/server";

import { mcpServersRepository } from "../db/repositories";
import { mcpServerUpdatesRepository } from "../db/repositories/mcp-server-updates.repo";
import {
  type ServerTemplateRow,
  serverTemplatesRepository,
} from "../db/repositories/server-templates.repo";
import { accessService } from "../lib/access/access.service";
import { hasCapability } from "../lib/access/policy";
import {
  forbiddenMessage,
  hasLevel,
  notFoundMessage,
} from "../lib/access/resource-guards";
import { activityLog } from "../lib/activity/activity-log.service";
import { configService } from "../lib/config.service";
import { parseServerLaunch } from "../lib/mcp-updates/package-launch";
import { RegistryError } from "../lib/mcp-updates/registries";
import { forEachLimited } from "../lib/mcp-updates/scheduler";
import { mcpUpdates, UpdateError } from "../lib/mcp-updates/update.service";
import { describeServerVersion } from "../lib/mcp-updates/version-view";
import { canManageTemplate } from "../lib/server-templates/template.service";

/**
 * Seeing the versions of a server follows the access to the server; what its
 * arguments reveal needs "edit". Another version is other code on the
 * MetaMCP host: trying, installing or automating one takes the same
 * permission as changing the command of a STDIO server. The version of a
 * server that follows a template is the template's: it takes the right to
 * change that one, and changes all its servers.
 */

const canChangeVersion = (
  principal: AccessPrincipal,
  access: ResourceAccess | null | undefined,
  template: ServerTemplateRow | undefined,
): boolean =>
  hasLevel(access, "edit") &&
  (!template || canManageTemplate(principal, template)) &&
  hasCapability(principal, "mcp_servers.create_stdio");

async function serverFor(
  uuid: string,
  principal: AccessPrincipal,
): Promise<{ server: DatabaseMcpServer; access: ResourceAccess }> {
  const server = await mcpServersRepository.findByUuid(uuid);
  const access = server
    ? await accessService.resolveAccessOne(principal, "mcp_server", server)
    : null;
  if (!server || !access) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: notFoundMessage("MCP server"),
    });
  }
  return { server, access };
}

async function serverToEdit(
  uuid: string,
  principal: AccessPrincipal,
): Promise<DatabaseMcpServer> {
  const { server, access } = await serverFor(uuid, principal);
  if (!hasLevel(access, "edit")) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: forbiddenMessage("edit this MCP server", "edit"),
    });
  }
  return server;
}

async function serverToUpdate(
  uuid: string,
  principal: AccessPrincipal,
): Promise<DatabaseMcpServer> {
  const server = await serverToEdit(uuid, principal);
  if (!hasCapability(principal, "mcp_servers.create_stdio")) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        'Access denied: another version runs other code on the MetaMCP host, which requires the "STDIO servers" permission. Ask an administrator.',
    });
  }
  const template = server.template_uuid
    ? await serverTemplatesRepository.findByUuid(server.template_uuid)
    : undefined;
  if (template && !canManageTemplate(principal, template)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "Access denied: the version of this server is that of its template, which you cannot change.",
    });
  }
  return server;
}

async function describeServers(
  principal: AccessPrincipal,
  servers: DatabaseMcpServer[],
): Promise<McpServerVersion[]> {
  const uuids = servers.map((server) => server.uuid);
  const [accessMap, rows, reported, templates] = await Promise.all([
    accessService.resolveAccess(principal, "mcp_server", servers),
    mcpServerUpdatesRepository.findByServerUuids(uuids),
    mcpServerUpdatesRepository.findReportedVersions(uuids),
    serverTemplatesRepository.findByUuids(
      servers.map((server) => server.template_uuid),
    ),
  ]);
  const templateUses = await serverTemplatesRepository.countServers([
    ...templates.keys(),
  ]);
  return servers.flatMap((server) => {
    const access = accessMap.get(server.uuid);
    if (!access) return [];
    const template = templates.get(server.template_uuid ?? "");
    return [
      describeServerVersion({
        server,
        row: rows.get(server.uuid),
        reportedVersion: reported.get(server.uuid),
        job: mcpUpdates.jobOf(server.uuid),
        canSeeConfiguration: hasLevel(access, "edit"),
        canUpdate: canChangeVersion(principal, access, template),
        template: template
          ? {
              name: template.name,
              serverCount: templateUses.get(template.uuid) ?? 1,
            }
          : null,
      }),
    ];
  });
}

async function accessibleServers(
  principal: AccessPrincipal,
): Promise<DatabaseMcpServer[]> {
  const filter = await accessService.accessibleFilter(principal, "mcp_server");
  return mcpServersRepository.findAllByAccess(filter);
}

/** Runs what may be refused for a reason the user can act on. */
async function attempt(task: () => Promise<void>): Promise<McpUpdateResult> {
  try {
    await task();
    return { success: true };
  } catch (error) {
    if (error instanceof UpdateError || error instanceof RegistryError) {
      return { success: false, message: error.message };
    }
    throw error;
  }
}

export const mcpUpdatesImplementations = {
  list: async (principal: AccessPrincipal): Promise<McpServerVersion[]> =>
    describeServers(principal, await accessibleServers(principal)),

  get: async (
    input: { uuid: string },
    principal: AccessPrincipal,
  ): Promise<McpServerVersionDetails> => {
    const { server, access } = await serverFor(input.uuid, principal);
    const [[version], events] = await Promise.all([
      describeServers(principal, [server]),
      mcpServerUpdatesRepository.listEvents(server.uuid),
    ]);
    // Errors can quote the command line and what the server printed
    const canSeeMessages = hasLevel(access, "edit");
    return {
      ...version,
      events: events.map((event) => ({
        uuid: event.uuid,
        createdAt: event.created_at,
        kind: event.kind,
        automatic: event.automatic,
        actorName: event.actor_name,
        fromVersion: event.from_version,
        toVersion: event.to_version,
        toolDiff: event.tool_diff,
        message: canSeeMessages ? event.message : null,
      })),
    };
  },

  releases: async (
    input: { uuid: string },
    principal: AccessPrincipal,
  ): Promise<PackageRelease[]> => {
    const server = await serverToEdit(input.uuid, principal);
    try {
      return await mcpUpdates.releases(server);
    } catch (error) {
      if (error instanceof UpdateError) {
        throw new TRPCError({ code: "BAD_GATEWAY", message: error.message });
      }
      throw error;
    }
  },

  check: async (
    input: { uuid?: string },
    principal: AccessPrincipal,
  ): Promise<CheckUpdatesResponse> => {
    if (input.uuid) {
      const server = await serverToEdit(input.uuid, principal);
      const result = await attempt(async () => {
        const checked = await mcpUpdates.check(server, { fresh: true });
        if (checked) await mcpUpdates.updateInBackground(server, checked);
      });
      return {
        ...result,
        checked: result.success ? 1 : 0,
        failed: result.success ? 0 : 1,
      };
    }

    const servers = await accessibleServers(principal);
    const accessMap = await accessService.resolveAccess(
      principal,
      "mcp_server",
      servers,
    );
    const rows = await mcpServerUpdatesRepository.findByServerUuids(
      servers.map((server) => server.uuid),
    );
    const followed = servers.filter(
      (server) =>
        hasLevel(accessMap.get(server.uuid), "edit") &&
        rows.get(server.uuid)?.policy !== "ignore" &&
        parseServerLaunch(server).tracked,
    );
    let failed = 0;
    await forEachLimited(followed, async (server) => {
      const { success } = await attempt(async () => {
        const checked = await mcpUpdates.check(server);
        if (checked) await mcpUpdates.updateInBackground(server, checked);
      });
      if (!success) failed++;
    });
    return { success: true, checked: followed.length - failed, failed };
  },

  startTrial: async (
    input: ServerVersionTarget,
    principal: AccessPrincipal,
  ): Promise<McpUpdateResult> => {
    const server = await serverToUpdate(input.uuid, principal);
    return attempt(() => mcpUpdates.startTrial(server, input.version));
  },

  startUpdate: async (
    input: UpdateServerVersionRequest,
    principal: AccessPrincipal,
  ): Promise<McpUpdateResult> => {
    const server = await serverToUpdate(input.uuid, principal);
    return attempt(() =>
      mcpUpdates.startUpdate(server, input.version, principal, {
        withoutTrial: input.withoutTrial,
      }),
    );
  },

  setPolicy: async (
    input: SetUpdatePolicyRequest,
    principal: AccessPrincipal,
  ): Promise<McpUpdateResult> => {
    const server = await serverToUpdate(input.uuid, principal);
    const before = await mcpServerUpdatesRepository.findByServerUuid(
      server.uuid,
    );
    const changes = {
      ...(input.policy && { policy: input.policy }),
      ...(input.autoLevel && { auto_level: input.autoLevel }),
      ...(input.skippedVersion !== undefined && {
        skipped_version: input.skippedVersion,
      }),
    };
    if (Object.keys(changes).length === 0) return { success: true };
    const together = server.template_uuid
      ? await serverTemplatesRepository.findServers([server.template_uuid])
      : [server];
    for (const { uuid } of together) {
      await mcpServerUpdatesRepository.save(uuid, changes);
    }
    await activityLog.record({
      actor: principal,
      action: "mcp_server.update_policy_changed",
      target: { type: "mcp_server", id: server.uuid, label: server.name },
      details: {
        from: {
          policy: before?.policy ?? "notify",
          level: before?.auto_level ?? "minor",
          skipped: before?.skipped_version ?? null,
        },
        to: changes,
      },
    });
    return { success: true };
  },

  getSettings: (): Promise<UpdateSettings> =>
    configService.getMcpUpdateSettings(),

  setSettings: async (
    input: UpdateSettings,
    principal: AccessPrincipal,
  ): Promise<McpUpdateResult> => {
    const before = await configService.getMcpUpdateSettings();
    await configService.setMcpUpdateSettings(input);
    if (JSON.stringify(before) !== JSON.stringify(input)) {
      await activityLog.record({
        actor: principal,
        action: "settings.updated",
        target: {
          type: "setting",
          id: "MCP_UPDATE_SETTINGS",
          label: "MCP_UPDATE_SETTINGS",
        },
        details: {
          changes: { MCP_UPDATE_SETTINGS: { from: before, to: input } },
        },
      });
    }
    return { success: true };
  },
};
