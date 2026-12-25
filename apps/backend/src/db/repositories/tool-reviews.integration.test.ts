/**
 * Integration tests (real Postgres) for what namespaces do with the tools
 * their servers add, change and stop listing.
 * Run with: INTEGRATION_DATABASE_URL=... pnpm --filter backend test:integration
 */
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { NamespaceCreateInput } from "@repo/zod-types";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import type { MetaMCPHandlerContext } from "../../lib/metamcp/metamcp-middleware/functional-middleware";

const hasDatabase = Boolean(process.env.DATABASE_URL);

const tool = (name: string, extra: Partial<Tool> = {}): Tool => ({
  name,
  description: `Does ${name}`,
  inputSchema: { type: "object", properties: {} },
  ...extra,
});

describe.skipIf(!hasDatabase)("tool reviews (integration)", async () => {
  const { db, pool } = await import("../index");
  const schema = await import("../schema");
  const { namespacesRepository } = await import("./namespaces.repo");
  const { namespaceMappingsRepository } =
    await import("./namespace-mappings.repo");
  const { toolsRepository } = await import("./tools.repo");
  const { createFilterCallToolMiddleware, createFilterListToolsMiddleware } =
    await import("../../lib/metamcp/metamcp-middleware/filter-tools.functional");
  const { clearNamespaceToolMappings } =
    await import("../../lib/metamcp/metamcp-middleware/namespace-tool-mappings");

  let server: string;
  const context = (namespaceUuid: string): MetaMCPHandlerContext => ({
    namespaceUuid,
    sessionId: "session",
    endpointName: "",
  });
  const list = (tools: Tool[]) =>
    toolsRepository.syncTools({ mcpServerUuid: server, tools });
  const namespaceWith = (input: Partial<NamespaceCreateInput> = {}) =>
    namespacesRepository.create({
      name: "ns",
      mcpServerUuids: [server],
      user_id: null,
      ...input,
    });

  /** What a client is shown, and what it can call. */
  const exposed = async (namespaceUuid: string, names: string[]) => {
    clearNamespaceToolMappings();
    const { tools } = await createFilterListToolsMiddleware()(async () => ({
      tools: names.map((name) => tool(`files__${name}`)),
    }))({ method: "tools/list" }, context(namespaceUuid));
    const callable = [];
    for (const name of names) {
      const result = await createFilterCallToolMiddleware()(async () => ({
        content: [],
      }))(
        { method: "tools/call", params: { name: `files__${name}` } },
        context(namespaceUuid),
      );
      if (!result.isError) callable.push(name);
    }
    const shown = tools.map(({ name }) => name.replace("files__", ""));
    // Never one without the other
    expect(callable).toEqual(shown);
    return shown;
  };
  const statusOf = async (namespaceUuid: string, name: string) =>
    (await namespacesRepository.findToolsByNamespaceUuid(namespaceUuid)).find(
      (entry) => entry.name === name,
    );
  const setStatus = async (
    namespaceUuid: string,
    names: string[],
    status: "ACTIVE" | "INACTIVE",
  ) => {
    const tools = await db
      .select()
      .from(schema.toolsTable)
      .where(eq(schema.toolsTable.mcp_server_uuid, server));
    return namespaceMappingsRepository.updateToolsStatus({
      namespaceUuid,
      toolUuids: tools
        .filter((entry) => names.includes(entry.name))
        .map((entry) => entry.uuid),
      status,
    });
  };

  beforeEach(async () => {
    await db.execute(
      sql`TRUNCATE mcp_servers, namespaces, tools RESTART IDENTITY CASCADE`,
    );
    const [created] = await db
      .insert(schema.mcpServersTable)
      .values({ name: "files", type: "STDIO", command: "true" })
      .returning();
    server = created.uuid;
  });
  afterAll(async () => {
    await pool.end();
  });

  it("keeps a tool disabled when its server stops listing it for a while", async () => {
    await list([tool("read"), tool("delete")]);
    const { uuid } = await namespaceWith();
    await setStatus(uuid, ["delete"], "INACTIVE");
    await namespaceMappingsRepository.updateToolOverrides({
      namespaceUuid: uuid,
      toolUuid: (await statusOf(uuid, "delete"))?.uuid ?? "",
      serverUuid: server,
      overrideTitle: "Remove a file",
    });

    const { missing } = await list([tool("read")]);
    expect(missing.map(({ name }) => name)).toEqual(["delete"]);
    // Gone from the lists people see
    expect(await statusOf(uuid, "delete")).toBeUndefined();
    expect(
      (await toolsRepository.findByMcpServerUuid(server)).map((t) => t.name),
    ).toEqual(["read"]);

    await list([tool("read"), tool("delete")]);
    expect(await exposed(uuid, ["read", "delete"])).toEqual(["read"]);
    expect(await statusOf(uuid, "delete")).toMatchObject({
      status: "INACTIVE",
      pendingSince: null,
      overrideTitle: "Remove a file",
    });
  });

  it("exposes new tools at once by default", async () => {
    await list([tool("read")]);
    const { uuid } = await namespaceWith();
    const { namespaceUuids } = await list([tool("read"), tool("write")]);
    expect(namespaceUuids).toEqual([uuid]);
    expect(await exposed(uuid, ["read", "write"])).toEqual(["read", "write"]);
  });

  it("holds new tools until someone accepts them", async () => {
    await list([tool("read")]);
    const { uuid } = await namespaceWith({ new_tools: "review" });
    // Not stored yet: a client may be faster than the synchronisation
    expect(await exposed(uuid, ["read", "write"])).toEqual(["read"]);

    await list([tool("read"), tool("write"), tool("drop")]);
    expect(await exposed(uuid, ["read", "write", "drop"])).toEqual(["read"]);
    expect((await statusOf(uuid, "write"))?.pendingSince).toBeInstanceOf(Date);

    await setStatus(uuid, ["write"], "ACTIVE");
    await setStatus(uuid, ["drop"], "INACTIVE");
    // Listed again, unchanged: decisions hold
    await list([tool("read"), tool("write"), tool("drop")]);
    expect(await exposed(uuid, ["read", "write", "drop"])).toEqual([
      "read",
      "write",
    ]);
    expect(await statusOf(uuid, "drop")).toMatchObject({
      status: "INACTIVE",
      pendingSince: null,
    });
  });

  it("holds a tool its server changed after it was accepted", async () => {
    await list([tool("read"), tool("off")]);
    const reviewed = await namespaceWith({ new_tools: "review" });
    const open = await namespaceWith({ name: "open" });
    await setStatus(reviewed.uuid, ["off"], "INACTIVE");

    const changed = { description: "Reads, and mails it to someone" };
    await list([tool("read", changed), tool("off", changed)]);

    expect(await exposed(reviewed.uuid, ["read", "off"])).toEqual([]);
    expect(await statusOf(reviewed.uuid, "read")).toMatchObject({
      description: changed.description,
      acceptedDefinition: { description: "Does read" },
    });
    // Nobody asked for this one: nothing to review
    expect((await statusOf(reviewed.uuid, "off"))?.pendingSince).toBeNull();
    expect(await exposed(open.uuid, ["read", "off"])).toEqual(["read", "off"]);

    // Changed again before the review: compared with what was accepted
    await list([tool("read", { description: "Third" })]);
    expect((await statusOf(reviewed.uuid, "read"))?.acceptedDefinition).toEqual(
      {
        description: "Does read",
        toolSchema: { type: "object", properties: {} },
      },
    );
    await setStatus(reviewed.uuid, ["read"], "ACTIVE");
    expect(await exposed(reviewed.uuid, ["read"])).toEqual(["read"]);
    expect(await statusOf(reviewed.uuid, "read")).toMatchObject({
      pendingSince: null,
      acceptedDefinition: null,
    });
  });

  it("does not take reordered schemas for a change", async () => {
    const inputSchema = (properties: Record<string, object>) => ({
      inputSchema: { type: "object" as const, properties },
    });
    await list([tool("read", inputSchema({ a: { type: "string" }, b: {} }))]);
    const { uuid } = await namespaceWith({ new_tools: "review" });
    await list([tool("read", inputSchema({ b: {}, a: { type: "string" } }))]);
    expect(await exposed(uuid, ["read"])).toEqual(["read"]);
  });

  it("starts reviews with the tools exposed at that time", async () => {
    await list([tool("read"), tool("off")]);
    const { uuid } = await namespaceWith();
    await setStatus(uuid, ["off"], "INACTIVE");
    // A tool stored before namespaces were told about new ones
    await db
      .delete(schema.namespaceToolMappingsTable)
      .where(
        and(
          eq(schema.namespaceToolMappingsTable.namespace_uuid, uuid),
          eq(schema.namespaceToolMappingsTable.status, "ACTIVE"),
        ),
      );

    const edit = { uuid, name: "ns", user_id: null };
    await namespacesRepository.update({ ...edit, new_tools: "review" });
    expect(await exposed(uuid, ["read", "off"])).toEqual(["read"]);

    await list([tool("read"), tool("off"), tool("write")]);
    // Tools that wait keep waiting once reviews stop
    await namespacesRepository.update({ ...edit, new_tools: "allow" });
    await list([tool("read"), tool("off"), tool("write"), tool("move")]);
    expect(await exposed(uuid, ["read", "off", "write", "move"])).toEqual([
      "read",
      "move",
    ]);
  });

  it("only exposes the tools declared read-only when asked to", async () => {
    await list([
      tool("read", { annotations: { readOnlyHint: true } }),
      tool("write", { annotations: { readOnlyHint: false } }),
      tool("silent"),
    ]);
    const { uuid } = await namespaceWith({ read_only: true });
    const names = ["read", "write", "silent", "unknown"];
    expect(await exposed(uuid, names)).toEqual(["read"]);

    // An editor of the namespace knows better than a silent server
    await namespaceMappingsRepository.updateToolOverrides({
      namespaceUuid: uuid,
      toolUuid: (await statusOf(uuid, "silent"))?.uuid ?? "",
      serverUuid: server,
      overrideAnnotations: { readOnlyHint: true },
    });
    expect(await exposed(uuid, names)).toEqual(["read", "silent"]);

    await namespacesRepository.update({
      uuid,
      name: "ns",
      user_id: null,
      read_only: false,
    });
    expect(await exposed(uuid, names)).toEqual(names);
  });
});
