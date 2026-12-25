import type {
  AccessPrincipal,
  ApiKeyListItem,
  AttentionItem,
  DatabaseMcpServer,
  McpServerVersion,
  ResourceAccess,
  SetupProgress,
} from "@repo/zod-types";

import {
  endpointsRepository,
  mcpServersRepository,
  namespacesRepository,
} from "../../db/repositories";
import { ApiKeysRepository } from "../../db/repositories/api-keys.repo";
import { attentionRepository } from "../../db/repositories/attention.repo";
import { mcpServerHealthRepository } from "../../db/repositories/mcp-server-health.repo";
import { accessService } from "../access/access.service";
import { hasLevel } from "../access/resource-guards";
import { describeServers } from "../mcp-updates/describe-servers";
import { healthOf } from "../metamcp/server-health";

/**
 * What someone has to deal with: servers that fail or must be updated, tools
 * to review, keys about to expire. The home page shows all they can act on;
 * alerts only tell the people in charge of a resource about it.
 */

const apiKeysRepository = new ApiKeysRepository();

const DAY_MS = 24 * 60 * 60 * 1000;
export const EXPIRY_NOTICE_MS = 7 * DAY_MS;
/** A key that expired long ago is no news. */
const EXPIRED_SHOWN_MS = 30 * DAY_MS;

const SEVERITIES = ["low", "moderate", "medium", "high", "critical"];

function highestSeverity(version: McpServerVersion): string | undefined {
  const rank = (severity: string | null) =>
    SEVERITIES.indexOf(severity?.toLowerCase() ?? "");
  return (
    version.advisories
      .map(({ severity }) => severity)
      .sort((a, b) => rank(b) - rank(a))[0]
      ?.toLowerCase() ?? undefined
  );
}

const inCharge = (access: ResourceAccess): boolean => access.reason !== "share";

/** Resources the reader can edit; only the ones they answer for if asked. */
async function editable<T extends { uuid: string; user_id: string | null }>(
  principal: AccessPrincipal,
  type: "mcp_server" | "namespace",
  resources: T[],
  onlyInCharge: boolean,
): Promise<T[]> {
  const access = await accessService.resolveAccess(principal, type, resources);
  return resources.filter(({ uuid }) => {
    const own = access.get(uuid);
    return !!own && hasLevel(own, "edit") && (!onlyInCharge || inCharge(own));
  });
}

async function serverItems(
  principal: AccessPrincipal,
  servers: DatabaseMcpServer[],
): Promise<AttentionItem[]> {
  const [versions, health] = await Promise.all([
    describeServers(principal, servers),
    mcpServerHealthRepository.findByServerUuids(
      servers.map(({ uuid }) => uuid),
    ),
  ]);
  const versionOf = new Map(versions.map((row) => [row.serverUuid, row]));

  return servers.flatMap((server) => {
    const items: AttentionItem[] = [];
    const common = {
      subject: { uuid: server.uuid, name: server.name },
      organisation: server.user_id === null,
    };
    const { status, lastErrorAt } = healthOf(server, health.get(server.uuid), {
      withError: false,
    });
    if (status === "failing" || status === "auth_required") {
      items.push({
        ...common,
        kind: status === "failing" ? "server_error" : "server_auth",
        since: lastErrorAt,
      });
    }

    const version = versionOf.get(server.uuid);
    const update =
      version?.status === "update_available" && !version.skipped
        ? (version.latestVersion ?? undefined)
        : undefined;
    if (version && version.advisories.length > 0) {
      items.push({
        ...common,
        kind: "vulnerability",
        since: version.checkedAt?.toISOString() ?? null,
        count: version.advisories.length,
        severity: highestSeverity(version),
        version: update,
      });
    } else if (version && update && version.policy !== "ignore") {
      items.push({
        ...common,
        kind: "update",
        since: version.latestPublishedAt?.toISOString() ?? null,
        version: update,
      });
    }
    return items;
  });
}

async function namespaceItems(
  namespaces: { uuid: string; name: string; user_id: string | null }[],
): Promise<AttentionItem[]> {
  const pending = await attentionRepository.pendingTools(
    namespaces.map(({ uuid }) => uuid),
  );
  return namespaces.flatMap(({ uuid, name, user_id }) => {
    const held = pending.get(uuid);
    if (!held) return [];
    return [
      {
        kind: "tools_review" as const,
        subject: { uuid, name },
        organisation: user_id === null,
        since: held.since.toISOString(),
        count: held.count,
      },
    ];
  });
}

function keyItems(keys: ApiKeyListItem[], now: number): AttentionItem[] {
  return keys.flatMap((key) => {
    const expiry = key.expires_at?.getTime();
    if (
      !key.is_active ||
      expiry === undefined ||
      expiry > now + EXPIRY_NOTICE_MS ||
      expiry < now - EXPIRED_SHOWN_MS
    ) {
      return [];
    }
    return [
      {
        kind: "api_key_expiry" as const,
        subject: { uuid: key.uuid, name: key.name },
        organisation: key.user_id === null,
        since: null,
        expiresAt: new Date(expiry).toISOString(),
      },
    ];
  });
}

const manageableKeys = (principal: AccessPrincipal) =>
  apiKeysRepository.list({
    userId: principal.userId,
    organization: principal.isAdmin,
  });

/** What is the most pressing comes first. */
const ORDER: AttentionItem["kind"][] = [
  "vulnerability",
  "server_auth",
  "server_error",
  "api_key_expiry",
  "tools_review",
  "update",
];

export const attentionService = {
  async itemsFor(
    principal: AccessPrincipal,
    options: { onlyInCharge: boolean },
  ): Promise<AttentionItem[]> {
    const [servers, namespaces, keys] = await Promise.all([
      accessService
        .accessibleFilter(principal, "mcp_server")
        .then((filter) => mcpServersRepository.findAllByAccess(filter)),
      accessService
        .accessibleFilter(principal, "namespace")
        .then((filter) => namespacesRepository.findAllByAccess(filter)),
      manageableKeys(principal),
    ]);
    const items = await Promise.all([
      editable(principal, "mcp_server", servers, options.onlyInCharge).then(
        (mine) => serverItems(principal, mine),
      ),
      editable(principal, "namespace", namespaces, options.onlyInCharge).then(
        namespaceItems,
      ),
      keyItems(keys, Date.now()),
    ]);
    return items
      .flat()
      .sort(
        (a, b) =>
          ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
          a.subject.name.localeCompare(b.subject.name),
      );
  },

  async progressOf(principal: AccessPrincipal): Promise<SetupProgress> {
    const [serverFilter, namespaceFilter] = await Promise.all([
      accessService.accessibleFilter(principal, "mcp_server"),
      accessService.accessibleFilter(principal, "namespace"),
    ]);
    const [servers, namespaces, endpoints, keys] = await Promise.all([
      mcpServersRepository.findAllByAccess(serverFilter),
      attentionRepository.namespaceUse(namespaceFilter),
      endpointsRepository.findAllWithNamespacesByAccess(namespaceFilter),
      manageableKeys(principal),
    ]);
    return {
      servers: servers.length,
      namespaces: namespaces.filled,
      endpoints: endpoints.length,
      apiKeys: keys.length,
      called: namespaces.called,
    };
  },
};
