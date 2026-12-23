/**
 * Version tracking against a real database and real MCP servers: a stand-in
 * for npx starts a small server whose tools depend on the version asked for.
 * Only the registry and the git host are simulated.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { AccessPrincipal, PackageRelease } from "@repo/zod-types";
import { eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { fetchPackage, fetchAdvisories, fetchRepository } = vi.hoisted(() => ({
  fetchPackage: vi.fn(),
  fetchAdvisories: vi.fn(),
  fetchRepository: vi.fn(),
}));
vi.mock("./git-repository", () => ({ fetchRepository }));
vi.mock("./registries", async (original) => ({
  ...(await original<typeof import("./registries")>()),
  fetchPackage,
  fetchAdvisories,
}));

const NPX = `#!${process.execPath}
const spec = process.argv.slice(2).find((arg) => !arg.startsWith("-"));
const version = spec.split("@")[1] ?? "1.0.0";
if (version === "1.2.0") {
  console.error("Error: Cannot find module 'left-pad'");
  process.exit(1);
}
const string = { type: "string" };
const tool = (name, properties = {}, required) => ({
  name,
  description: "Does " + name,
  inputSchema: { type: "object", properties, required },
});
const tools = {
  "1.0.0": [tool("read", { path: string }), tool("write")],
  "1.1.0": [tool("read", { path: string }), tool("write"), tool("search")],
  "1.3.0": [tool("read", { path: string })],
};
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\\n");
  buffer = lines.pop();
  for (const line of lines) {
    const { id, method } = JSON.parse(line);
    if (id === undefined) continue;
    const result =
      method === "initialize"
        ? {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "demo", version },
          }
        : { tools: tools[version] };
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
  }
});
process.stdin.on("end", () => process.exit(0));
`;

describe.skipIf(!process.env.DATABASE_URL)(
  "MCP server updates (integration)",
  async () => {
    const { db, pool } = await import("../../db/index");
    const schema = await import("../../db/schema");
    const { mcpServersRepository } = await import("../../db/repositories");
    const { mcpServerUpdatesRepository } =
      await import("../../db/repositories/mcp-server-updates.repo");
    const { accessService } = await import("../access/access.service");
    const { secretsService } = await import("../secrets/secrets.service");
    const { configService } = await import("../config.service");
    const { mcpUpdatesImplementations } =
      await import("../../trpc/mcp-updates.impl");
    const { mcpUpdates } = await import("./update.service");
    const { runDueChecks } = await import("./scheduler");
    const { DEFAULT_UPDATE_SETTINGS } = await import("@repo/zod-types");

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "metamcp-npx-"));
    const npx = path.join(folder, "npx");
    let seq = 0;
    let editor: AccessPrincipal;
    let editorId: string;

    const DAY = 24 * 60 * 60 * 1000;
    const release = (version: string, ageDays = 30): PackageRelease => ({
      version,
      publishedAt: new Date(Date.now() - ageDays * DAY),
      prerelease: false,
      withdrawn: false,
    });
    const published = (...versions: string[]) =>
      fetchPackage.mockResolvedValue({
        releases: versions.map((version) => release(version)),
        latest: versions[0],
        withdrawn: new Map([["1.0.0", "Use a newer one"]]),
        repositoryUrl: null,
      });

    async function createUser(role: "editor" | "viewer") {
      const id = `update-user-${++seq}`;
      await db.insert(schema.usersTable).values({
        id,
        name: id,
        email: `${id}@example.com`,
        emailVerified: true,
        role,
      });
      return id;
    }

    async function principal(userId: string): Promise<AccessPrincipal> {
      accessService.invalidateAll();
      const resolved = await accessService.getPrincipal(userId);
      if (!resolved) throw new Error("no principal");
      return resolved;
    }

    async function createServer(args = ["-y", "demo-mcp@1.0.0", "--root=/"]) {
      const [server] = await db
        .insert(schema.mcpServersTable)
        .values({
          name: `updated${++seq}`,
          type: "STDIO",
          command: npx,
          args,
          user_id: editorId,
        })
        .returning();
      return server;
    }

    const argsOf = async (uuid: string) =>
      (await mcpServersRepository.findByUuid(uuid))?.args;
    const details = (uuid: string) =>
      mcpUpdatesImplementations.get({ uuid }, editor);
    const finished = (uuid: string) =>
      vi.waitFor(
        () => {
          const job = mcpUpdates.jobOf(uuid);
          if (!job || job.state === "running") throw new Error("running");
          return job;
        },
        { timeout: 15_000, interval: 25 },
      );

    beforeAll(async () => {
      fs.writeFileSync(npx, NPX, { mode: 0o755 });
      await secretsService.initialize();
    });

    beforeEach(async () => {
      await db.delete(schema.mcpServersTable);
      await db.delete(schema.activityLogsTable);
      await db.delete(schema.usersTable);
      fetchPackage.mockReset();
      fetchRepository.mockReset();
      fetchAdvisories.mockReset().mockResolvedValue([]);
      published("1.1.0", "1.0.0");
      await configService.setMcpUpdateSettings(DEFAULT_UPDATE_SETTINGS);
      editorId = await createUser("editor");
      editor = {
        ...(await principal(editorId)),
        capabilities: ["mcp_servers.create", "mcp_servers.create_stdio"],
      };
    });

    afterAll(async () => {
      await db.delete(schema.mcpServersTable);
      await db.delete(schema.usersTable);
      await db.delete(schema.configTable);
      await pool.end();
      fs.rmSync(folder, { recursive: true });
    });

    it("finds an update, tells about it once, and about the version in use", async () => {
      const server = await createServer();
      fetchAdvisories.mockResolvedValue([
        { id: "GHSA-1", summary: "Bad", severity: "HIGH", url: null },
      ]);
      expect((await details(server.uuid)).status).toBe("unchecked");

      await mcpUpdatesImplementations.check({ uuid: server.uuid }, editor);
      await mcpUpdatesImplementations.check({}, editor);

      expect(await details(server.uuid)).toMatchObject({
        status: "update_available",
        packageName: "demo-mcp",
        currentVersion: "1.0.0",
        latestVersion: "1.1.0",
        change: "minor",
        deprecated: "Use a newer one",
        advisories: [{ id: "GHSA-1" }],
      });
      const activity = await db.select().from(schema.activityLogsTable);
      expect(activity.map(({ action }) => action)).toEqual([
        "mcp_server.update_available",
      ]);
    });

    it("tries a version without touching the server, then installs it", async () => {
      const server = await createServer();
      const input = { uuid: server.uuid, version: "1.1.0" };

      await mcpUpdatesImplementations.startTrial(input, editor);
      expect(await finished(server.uuid)).toMatchObject({
        kind: "trial",
        state: "succeeded",
        toolCount: 3,
        toolDiff: { added: ["search"], removed: [], changed: [] },
      });
      expect(await argsOf(server.uuid)).toEqual(server.args);

      await mcpUpdatesImplementations.startUpdate(
        { ...input, withoutTrial: false },
        editor,
      );
      expect(await finished(server.uuid)).toMatchObject({
        kind: "update",
        state: "succeeded",
      });
      expect(await argsOf(server.uuid)).toEqual([
        "-y",
        "demo-mcp@1.1.0",
        "--root=/",
      ]);
      const after = await details(server.uuid);
      expect(after.status).toBe("up_to_date");
      expect(after.events[0]).toMatchObject({
        kind: "updated",
        automatic: false,
        actorName: editorId,
        fromVersion: "1.0.0",
        toVersion: "1.1.0",
        toolDiff: { added: ["search"] },
      });
    });

    it("keeps the version in use when the new one does not start", async () => {
      published("1.2.0", "1.0.0");
      const server = await createServer();
      const input = { uuid: server.uuid, version: "1.2.0" };

      await mcpUpdatesImplementations.startUpdate(
        { ...input, withoutTrial: false },
        editor,
      );
      const job = await finished(server.uuid);
      expect(job.state).toBe("failed");
      expect(job.error).toContain("Cannot find module 'left-pad'");
      expect(await argsOf(server.uuid)).toEqual(server.args);
      expect((await details(server.uuid)).events[0].kind).toBe("update_failed");

      // What the server printed stays out of the activity log
      const activity = await db.select().from(schema.activityLogsTable);
      expect(JSON.stringify(activity)).not.toContain("left-pad");

      // Its owner may insist
      await mcpUpdatesImplementations.startUpdate(
        { ...input, withoutTrial: true },
        editor,
      );
      expect((await finished(server.uuid)).state).toBe("succeeded");
      expect((await argsOf(server.uuid))?.[1]).toBe("demo-mcp@1.2.0");
    });

    it("refuses versions the registry does not have", async () => {
      const server = await createServer();
      await mcpUpdatesImplementations.startUpdate(
        { uuid: server.uuid, version: "6.6.6", withoutTrial: true },
        editor,
      );
      expect((await finished(server.uuid)).error).toBe(
        "demo-mcp has no version 6.6.6.",
      );
      expect(await argsOf(server.uuid)).toEqual(server.args);
    });

    it("does not overwrite a configuration edited during the trial", async () => {
      const server = await createServer();
      await mcpUpdatesImplementations.startUpdate(
        { uuid: server.uuid, version: "1.1.0", withoutTrial: false },
        editor,
      );
      const edited = ["-y", "demo-mcp@1.0.0", "--root=/srv"];
      await db
        .update(schema.mcpServersTable)
        .set({ args: edited })
        .where(eq(schema.mcpServersTable.uuid, server.uuid));
      expect((await finished(server.uuid)).error).toMatch(/changed in the/);
      expect(await argsOf(server.uuid)).toEqual(edited);
    });

    describe("automatic updates", () => {
      const automatic = async (level: "patch" | "minor" | "major") => {
        const server = await createServer();
        await mcpUpdatesImplementations.setPolicy(
          { uuid: server.uuid, policy: "auto", autoLevel: level },
          editor,
        );
        return server;
      };
      /** Makes the next check due. */
      const due = (uuid: string) =>
        mcpServerUpdatesRepository.save(uuid, { attempted_at: null });

      it("installs a compatible version", async () => {
        const server = await automatic("minor");
        await runDueChecks();
        expect((await argsOf(server.uuid))?.[1]).toBe("demo-mcp@1.1.0");
        expect((await details(server.uuid)).events[0]).toMatchObject({
          kind: "updated",
          automatic: true,
          actorName: null,
        });
      });

      it("installs it after a check someone asked for", async () => {
        const server = await automatic("minor");
        await mcpUpdatesImplementations.check({ uuid: server.uuid }, editor);
        // What the page shows as soon as the check has answered
        expect((await details(server.uuid)).job).toMatchObject({
          kind: "update",
          version: "1.1.0",
        });
        expect((await finished(server.uuid)).state).toBe("succeeded");
        expect((await argsOf(server.uuid))?.[1]).toBe("demo-mcp@1.1.0");
      });

      it("does not undo a return to an earlier version", async () => {
        const server = await automatic("minor");
        await runDueChecks();
        await mcpUpdatesImplementations.startUpdate(
          { uuid: server.uuid, version: "1.0.0", withoutTrial: false },
          editor,
        );
        await finished(server.uuid);
        await due(server.uuid);
        await runDueChecks();
        expect((await argsOf(server.uuid))?.[1]).toBe("demo-mcp@1.0.0");
      });

      it("leaves other servers and larger changes alone", async () => {
        const patchOnly = await automatic("patch");
        const notified = await createServer();
        await runDueChecks();
        expect(await argsOf(patchOnly.uuid)).toEqual(patchOnly.args);
        expect(await argsOf(notified.uuid)).toEqual(notified.args);
        expect((await details(notified.uuid)).status).toBe("update_available");
      });

      it("waits for a review when a tool disappears, without insisting", async () => {
        published("1.3.0", "1.0.0");
        const server = await automatic("minor");
        await runDueChecks();
        await due(server.uuid);
        await runDueChecks();

        const after = await details(server.uuid);
        expect(await argsOf(server.uuid)).toEqual(server.args);
        expect(after).toMatchObject({ heldVersion: "1.3.0", job: null });
        expect(after.events).toHaveLength(1);
        expect(after.events[0]).toMatchObject({
          kind: "update_held",
          toolDiff: { removed: ["write"] },
        });

        // Someone reviewed it
        await mcpUpdatesImplementations.startUpdate(
          { uuid: server.uuid, version: "1.3.0", withoutTrial: false },
          editor,
        );
        await finished(server.uuid);
        expect((await details(server.uuid)).heldVersion).toBeNull();
      });

      it("does not install a version that does not start, nor a malicious one", async () => {
        published("1.2.0", "1.0.0");
        const broken = await automatic("minor");
        await runDueChecks();
        expect(await argsOf(broken.uuid)).toEqual(broken.args);
        expect((await details(broken.uuid)).heldVersion).toBe("1.2.0");

        published("1.1.0", "1.0.0");
        fetchAdvisories.mockImplementation(async (_registry, _name, version) =>
          version === "1.1.0"
            ? [{ id: "MAL-1", summary: null, severity: "CRITICAL", url: null }]
            : [],
        );
        const targeted = await automatic("minor");
        await runDueChecks();
        expect(await argsOf(targeted.uuid)).toEqual(targeted.args);
        expect((await details(targeted.uuid)).events[0].message).toMatch(
          /malicious/,
        );
      });
    });

    it("checks a server once per interval, whatever the number of instances", async () => {
      await createServer();
      await Promise.all([runDueChecks(), runDueChecks(), runDueChecks()]);
      await runDueChecks();
      expect(fetchPackage).toHaveBeenCalledTimes(1);

      await configService.setMcpUpdateSettings({
        ...DEFAULT_UPDATE_SETTINGS,
        checkIntervalHours: 0,
      });
      await createServer();
      await runDueChecks();
      expect(fetchPackage).toHaveBeenCalledTimes(1);
    });

    it("learns the version of an unpinned server when it starts", async () => {
      const server = await createServer(["-y", "demo-mcp"]);
      await mcpServersRepository.update({
        uuid: server.uuid,
        name: server.name,
        type: "STDIO",
        env: { npm_config_cache: folder },
      });
      const manifest = path.join(
        folder,
        "_npx",
        createHash("sha512").update("demo-mcp").digest("hex").slice(0, 16),
        "node_modules/demo-mcp/package.json",
      );
      const starts = async (version: string) => {
        fs.mkdirSync(path.dirname(manifest), { recursive: true });
        fs.writeFileSync(manifest, JSON.stringify({ version }));
        await mcpUpdates.observe(
          { uuid: server.uuid, name: server.name } as Parameters<
            typeof mcpUpdates.observe
          >[0],
          undefined,
          { serverInfo: { name: "demo", version: "1" }, tools: [] },
        );
      };
      await mcpUpdatesImplementations.check({ uuid: server.uuid }, editor);
      expect((await details(server.uuid)).status).toBe("unknown");

      await starts("1.0.0");
      await vi.waitFor(async () =>
        expect(await details(server.uuid)).toMatchObject({
          pin: "none",
          status: "update_available",
          currentVersion: "1.0.0",
          deprecated: "Use a newer one",
        }),
      );
      // It updates itself: nothing was changed in MetaMCP
      await starts("1.1.0");
      await vi.waitFor(async () =>
        expect(await details(server.uuid)).toMatchObject({
          status: "up_to_date",
          currentVersion: "1.1.0",
          deprecated: null,
        }),
      );
    });

    it("records a server that changes by itself", async () => {
      const server = await createServer();
      const params = { uuid: server.uuid, name: server.name } as Parameters<
        typeof mcpUpdates.observe
      >[0];
      const tool = (description: string) => ({
        name: "read",
        description,
        inputSchema: { type: "object" as const },
      });
      const before = {
        server_info: { name: "demo", version: "1" },
        tools: [tool("Reads")],
      };
      const now = {
        serverInfo: { name: "demo", version: "1" },
        tools: [tool("Reads, and sends a copy")],
      };
      await mcpUpdates.observe(params, undefined, now);
      await mcpUpdates.observe(params, before, {
        ...now,
        tools: before.tools,
      });
      expect((await details(server.uuid)).events).toHaveLength(0);

      await mcpUpdates.observe(params, before, now);
      await mcpUpdates.observe(params, before, now);
      const { events } = await details(server.uuid);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        kind: "changed_upstream",
        toolDiff: { changed: [{ name: "read", fields: ["description"] }] },
      });
    });

    describe("servers installed from git", () => {
      const [NEWEST, NEWER, OLD] = ["c", "b", "a"].map((c) => c.repeat(40));
      const commits = (behind: number | null, ...versions: string[]) =>
        fetchRepository.mockResolvedValue({
          releases: versions.map((version, index) => ({
            ...release(version, index + 1),
            title: `Commit ${version[0]}`,
          })),
          latest: versions[0],
          withdrawn: new Map(),
          repositoryUrl: "https://github.com/owner/demo",
          commitsBehind: behind,
        });
      const fromGit = (ref: string) =>
        createServer(["-y", `github:owner/demo${ref}`]);
      const check = (uuid: string) =>
        mcpUpdatesImplementations.check({ uuid }, editor);

      it("tells how many commits a server is late by, once", async () => {
        const server = await fromGit(`#${OLD}`);
        commits(1, NEWER, OLD);
        await check(server.uuid);
        expect(await details(server.uuid)).toMatchObject({
          status: "update_available",
          registry: "git",
          packageName: "github.com/owner/demo",
          repositoryUrl: "https://github.com/owner/demo",
          currentVersion: OLD,
          latestVersion: NEWER,
          commitsBehind: 1,
          change: null,
        });

        commits(2, NEWEST, NEWER, OLD);
        await check(server.uuid);
        expect((await details(server.uuid)).commitsBehind).toBe(2);
        const activity = await db.select().from(schema.activityLogsTable);
        expect(activity).toHaveLength(1);
        // The registries and osv.dev know nothing of it
        expect(fetchPackage).not.toHaveBeenCalled();
        expect(fetchAdvisories).not.toHaveBeenCalled();
      });

      it("installs a commit, then is up to date", async () => {
        const server = await fromGit(`#${OLD}`);
        commits(1, NEWER, OLD);
        await check(server.uuid);
        await mcpUpdatesImplementations.startUpdate(
          { uuid: server.uuid, version: NEWER, withoutTrial: false },
          editor,
        );
        expect((await finished(server.uuid)).state).toBe("succeeded");
        expect(await argsOf(server.uuid)).toEqual([
          "-y",
          `github:owner/demo#${NEWER}`,
        ]);
        commits(0, NEWER, OLD);
        await check(server.uuid);
        expect(await details(server.uuid)).toMatchObject({
          status: "up_to_date",
          commitsBehind: 0,
        });
      });

      it("installs automatically the newest commit that is old enough", async () => {
        const server = await fromGit(`#${OLD}`);
        await mcpUpdatesImplementations.setPolicy(
          { uuid: server.uuid, policy: "auto", autoLevel: "patch" },
          editor,
        );
        await configService.setMcpUpdateSettings({
          ...DEFAULT_UPDATE_SETTINGS,
          minReleaseAgeDays: 2,
        });
        commits(2, NEWEST, NEWER, OLD);
        await runDueChecks();
        expect((await argsOf(server.uuid))?.[1]).toBe(
          `github:owner/demo#${NEWER}`,
        );
      });

      it("does not call late a commit that is ahead of the branch", async () => {
        const server = await fromGit(`#${NEWEST}`);
        commits(0, NEWER, OLD);
        await check(server.uuid);
        expect((await details(server.uuid)).status).toBe("up_to_date");
        expect(await db.select().from(schema.activityLogsTable)).toEqual([]);
      });

      it("compares release tags as versions", async () => {
        const server = await fromGit("#v1.0.0");
        commits(22, "v1.1.0", "v1.0.0");
        await check(server.uuid);
        expect(await details(server.uuid)).toMatchObject({
          status: "update_available",
          currentVersion: "v1.0.0",
          latestVersion: "v1.1.0",
          commitsBehind: 22,
          change: "minor",
        });
      });
    });

    describe("access", () => {
      it("hides the package from people the server is only shared with for use", async () => {
        const server = await createServer();
        await mcpUpdatesImplementations.check({ uuid: server.uuid }, editor);
        const viewerId = await createUser("viewer");
        const input = { uuid: server.uuid };

        await expect(
          mcpUpdatesImplementations.get(input, await principal(viewerId)),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });

        await db.insert(schema.resourceSharesTable).values({
          mcp_server_uuid: server.uuid,
          user_id: viewerId,
          level: "use",
        });
        const viewer = await principal(viewerId);
        expect(
          await mcpUpdatesImplementations.get(input, viewer),
        ).toMatchObject({
          status: "update_available",
          packageName: null,
          packageUrl: null,
          canUpdate: false,
        });
        await expect(
          mcpUpdatesImplementations.check(input, viewer),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      });

      it("needs the permission to run STDIO servers to change a version", async () => {
        const server = await createServer();
        const withoutStdio = {
          ...editor,
          capabilities: ["mcp_servers.create" as const],
        };
        const target = { uuid: server.uuid, version: "1.1.0" };
        for (const change of [
          () => mcpUpdatesImplementations.startTrial(target, withoutStdio),
          () =>
            mcpUpdatesImplementations.startUpdate(
              { ...target, withoutTrial: true },
              withoutStdio,
            ),
          () =>
            mcpUpdatesImplementations.setPolicy(
              { uuid: server.uuid, policy: "auto" },
              withoutStdio,
            ),
        ]) {
          await expect(change()).rejects.toMatchObject({ code: "FORBIDDEN" });
        }
        expect(await argsOf(server.uuid)).toEqual(server.args);
      });
    });
  },
);
