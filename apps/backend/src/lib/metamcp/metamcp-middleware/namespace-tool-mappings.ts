import { McpServerStatusEnum, type NewToolsPolicy } from "@repo/zod-types";
import { eq, sql } from "drizzle-orm";

import { db } from "../../../db/index";
import {
  mcpServersTable,
  namespaceServerMappingsTable,
  namespacesTable,
  namespaceToolMappingsTable,
  toolsTable,
} from "../../../db/schema";
import { createToolName } from "../tool-name-parser";
import { sanitizeName } from "../utils";

export interface NamespaceServerRow {
  uuid: string;
  name: string;
  status: "ACTIVE" | "INACTIVE";
}

export interface NamespaceToolRow {
  serverUuid: string;
  toolName: string;
  status: "ACTIVE" | "INACTIVE";
  overrideName: string | null;
  overrideTitle: string | null;
  overrideDescription: string | null;
  overrideAnnotations: Record<string, unknown> | null;
  /** Hints of the server itself */
  annotations?: Record<string, unknown> | null;
  /** Waits for someone to accept it (its status is INACTIVE meanwhile) */
  pending?: boolean;
}

/** Which tools of its servers the namespace exposes. */
export interface ToolPolicy {
  newTools: NewToolsPolicy;
  readOnly: boolean;
}

/** Why a namespace does not expose a tool. */
export type ToolRefusal = "inactive" | "pending" | "not_read_only";

/**
 * The servers and tools of one namespace, indexed by the names MCP clients
 * use (`<server>__<tool>`).
 *
 * Server names are unique per owner only: always look a server up among
 * those of the namespace, never by its name alone. When a namespace holds
 * two servers of the same name, a tool belongs to the first one that has it,
 * by the order tools/list and tools/call route with (active servers first,
 * then the smallest uuid).
 */
export class NamespaceToolMappings {
  private readonly servers: NamespaceServerRow[];
  private readonly toolsByName = new Map<string, NamespaceToolRow>();
  private readonly originalNames = new Map<string, string>();

  constructor(
    servers: NamespaceServerRow[],
    tools: NamespaceToolRow[],
    private readonly policy: ToolPolicy = {
      newTools: "allow",
      readOnly: false,
    },
  ) {
    const isActive = (server: NamespaceServerRow) =>
      server.status === McpServerStatusEnum.enum.ACTIVE;
    this.servers = [...servers].sort((a, b) => {
      if (isActive(a) !== isActive(b)) return isActive(a) ? -1 : 1;
      return a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0;
    });

    const toolsByServer = new Map<string, NamespaceToolRow[]>();
    for (const tool of tools) {
      const list = toolsByServer.get(tool.serverUuid) ?? [];
      list.push(tool);
      toolsByServer.set(tool.serverUuid, list);
    }
    for (const server of this.servers) {
      const prefix = sanitizeName(server.name);
      for (const tool of toolsByServer.get(server.uuid) ?? []) {
        const name = createToolName(prefix, tool.toolName);
        if (this.toolsByName.has(name)) continue;
        this.toolsByName.set(name, tool);
        const overrideName = tool.overrideName?.trim();
        if (!overrideName) continue;
        const override = createToolName(prefix, overrideName);
        if (!this.originalNames.has(override)) {
          this.originalNames.set(override, name);
        }
      }
    }
  }

  /** The mapping of a tool, by its original prefixed name. */
  tool(name: string): NamespaceToolRow | undefined {
    return this.toolsByName.get(name);
  }

  /**
   * Why the namespace does not expose a tool, by its original prefixed name;
   * undefined when it does.
   */
  refusalOf(name: string): ToolRefusal | undefined {
    const tool = this.tool(name);
    if (tool?.pending) return "pending";
    if (tool?.status === McpServerStatusEnum.enum.INACTIVE) return "inactive";
    // A tool MetaMCP has not stored yet
    if (!tool && this.policy.newTools === "review") return "pending";
    if (this.policy.readOnly) {
      const hint =
        tool?.overrideAnnotations?.readOnlyHint ??
        tool?.annotations?.readOnlyHint;
      if (hint !== true) return "not_read_only";
    }
    return undefined;
  }

  /** The original prefixed name behind the one a client sees. */
  originalName(name: string): string {
    return this.originalNames.get(name) ?? name;
  }

  /** Whether the server is (still) part of the namespace. */
  exposes(serverUuid: string, includeInactive: boolean = false): boolean {
    return this.servers.some(
      (server) =>
        server.uuid === serverUuid &&
        (includeInactive || server.status === McpServerStatusEnum.enum.ACTIVE),
    );
  }

  /** The server a client-visible tool name routes to. */
  serverOf(
    name: string,
    serverPrefix: string,
  ): Pick<NamespaceServerRow, "uuid" | "name"> | undefined {
    const uuid = this.tool(this.originalName(name))?.serverUuid;
    return (
      this.servers.find((server) => server.uuid === uuid) ??
      // Not synchronised to the database yet
      this.servers.find((server) => sanitizeName(server.name) === serverPrefix)
    );
  }
}

async function load(namespaceUuid: string): Promise<NamespaceToolMappings> {
  const [servers, tools, [policy]] = await Promise.all([
    db
      .select({
        uuid: mcpServersTable.uuid,
        name: mcpServersTable.name,
        status: namespaceServerMappingsTable.status,
      })
      .from(namespaceServerMappingsTable)
      .innerJoin(
        mcpServersTable,
        eq(mcpServersTable.uuid, namespaceServerMappingsTable.mcp_server_uuid),
      )
      .where(eq(namespaceServerMappingsTable.namespace_uuid, namespaceUuid)),
    db
      .select({
        serverUuid: namespaceToolMappingsTable.mcp_server_uuid,
        toolName: toolsTable.name,
        status: namespaceToolMappingsTable.status,
        overrideName: namespaceToolMappingsTable.override_name,
        overrideTitle: namespaceToolMappingsTable.override_title,
        overrideDescription: namespaceToolMappingsTable.override_description,
        overrideAnnotations: namespaceToolMappingsTable.override_annotations,
        annotations: toolsTable.annotations,
        pending: sql<boolean>`${namespaceToolMappingsTable.pending_since} is not null`,
      })
      .from(namespaceToolMappingsTable)
      .innerJoin(
        toolsTable,
        eq(toolsTable.uuid, namespaceToolMappingsTable.tool_uuid),
      )
      .where(eq(namespaceToolMappingsTable.namespace_uuid, namespaceUuid)),
    db
      .select({
        newTools: namespacesTable.new_tools,
        readOnly: namespacesTable.read_only,
      })
      .from(namespacesTable)
      .where(eq(namespacesTable.uuid, namespaceUuid)),
  ]);
  return new NamespaceToolMappings(servers, tools, policy);
}

/** Long enough for the middlewares of one request to share a read. */
const TTL_MS = 1_000;
const MAX_ENTRIES = 1_000;

const cache = new Map<
  string,
  { mappings: Promise<NamespaceToolMappings>; expiresAt: number }
>();

/**
 * The mappings of a namespace, at most one second old. Rejects when the
 * database cannot be read: callers must then refuse the request rather than
 * treat every tool as allowed.
 */
export function getNamespaceToolMappings(
  namespaceUuid: string,
): Promise<NamespaceToolMappings> {
  const cached = cache.get(namespaceUuid);
  if (cached && cached.expiresAt > Date.now()) return cached.mappings;

  if (cache.size >= MAX_ENTRIES) cache.clear();
  const mappings = load(namespaceUuid);
  const entry = { mappings, expiresAt: Date.now() + TTL_MS };
  cache.set(namespaceUuid, entry);
  mappings.catch(() => {
    if (cache.get(namespaceUuid) === entry) cache.delete(namespaceUuid);
  });
  return mappings;
}

/** Call after changing the servers or tools of a namespace. */
export function clearNamespaceToolMappings(namespaceUuid?: string): void {
  if (namespaceUuid) {
    cache.delete(namespaceUuid);
  } else {
    cache.clear();
  }
}
