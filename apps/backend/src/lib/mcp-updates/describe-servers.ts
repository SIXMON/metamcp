import type {
  AccessPrincipal,
  DatabaseMcpServer,
  McpServerVersion,
  ResourceAccess,
} from "@repo/zod-types";

import { mcpServersRepository } from "../../db/repositories";
import { mcpServerUpdatesRepository } from "../../db/repositories/mcp-server-updates.repo";
import {
  type ServerTemplateRow,
  serverTemplatesRepository,
} from "../../db/repositories/server-templates.repo";
import { accessService } from "../access/access.service";
import { hasCapability } from "../access/policy";
import { hasLevel } from "../access/resource-guards";
import { canManageTemplate } from "../server-templates/template.service";
import { mcpUpdates } from "./update.service";
import { describeServerVersion } from "./version-view";

const canChangeVersion = (
  principal: AccessPrincipal,
  access: ResourceAccess | null | undefined,
  template: ServerTemplateRow | undefined,
): boolean =>
  hasLevel(access, "edit") &&
  (!template || canManageTemplate(principal, template)) &&
  hasCapability(principal, "mcp_servers.create_stdio");

/** The versions of servers, as `principal` may see them. */
export async function describeServers(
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

export async function accessibleServers(
  principal: AccessPrincipal,
): Promise<DatabaseMcpServer[]> {
  const filter = await accessService.accessibleFilter(principal, "mcp_server");
  return mcpServersRepository.findAllByAccess(filter);
}
