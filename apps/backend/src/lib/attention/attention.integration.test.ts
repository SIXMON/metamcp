/**
 * Integration tests (real Postgres, real processes and a real webhook) for
 * what needs someone's attention: servers that fail, keys that expire, and
 * who is told about it.
 * Run with: INTEGRATION_DATABASE_URL=... pnpm --filter backend test:integration
 */
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import type { AccessPrincipal } from "@repo/zod-types";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const hasDatabase = Boolean(process.env.DATABASE_URL);

// Works only while the file next to it exists
const SERVER = `
const fs = require("node:fs");
if (!fs.existsSync(process.argv[2])) {
  console.error("Missing configuration");
  process.exit(3);
}
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  const reply = (result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
  if (method === "initialize") reply({
    protocolVersion: params.protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: "demo", version: "1.2.3" },
  });
  if (method === "tools/list") reply({
    tools: [{ name: "read", inputSchema: { type: "object" } }],
  });
});
`;

describe.skipIf(!hasDatabase)("attention (integration)", async () => {
  const { db, pool } = await import("../../db/index");
  const schema = await import("../../db/schema");
  const { ApiKeysRepository } =
    await import("../../db/repositories/api-keys.repo");
  const { attentionRepository } =
    await import("../../db/repositories/attention.repo");
  const { accessService } = await import("../access/access.service");
  const { secretsService } = await import("../secrets/secrets.service");
  const { mcpServersImplementations } =
    await import("../../trpc/mcp-servers.impl");
  const { attentionImplementations } =
    await import("../../trpc/attention.impl");
  const { connectMetaMcpClient } = await import("../metamcp/client");
  const { serverErrorTracker } =
    await import("../metamcp/server-error-tracker");
  const { serverHealth } = await import("../metamcp/server-health");
  const { convertDbServerToParams } = await import("../metamcp/utils");
  const { sendAlerts } = await import("./alerts.service");

  const apiKeys = new ApiKeysRepository();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "attention-"));
  const program = path.join(folder, "server.cjs");
  const configuration = path.join(folder, "configuration");

  const received: { text: string; alerts: { kind: string }[] }[] = [];
  let webhookStatus = 200;
  const webhook = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push(JSON.parse(body));
      res.writeHead(webhookStatus).end();
    });
  });
  let webhookUrl = "";
  let seq = 0;
  let owner: AccessPrincipal;
  let other: AccessPrincipal;

  async function createUser(role: "admin" | "editor") {
    const id = `attention-${++seq}`;
    await db
      .insert(schema.usersTable)
      .values({ id, name: id, email: `${id}@example.test`, role });
    accessService.invalidateAll();
    const principal = await accessService.getPrincipal(id);
    if (!principal) throw new Error("no principal");
    return {
      ...principal,
      capabilities: ["mcp_servers.create" as const],
    };
  }
  async function createServer(userId: string | null = owner.userId) {
    const [server] = await db
      .insert(schema.mcpServersTable)
      .values({
        name: `attention${++seq}`,
        type: "STDIO",
        command: process.execPath,
        args: [program, configuration],
        user_id: userId,
      })
      .returning();
    return server;
  }
  const healthOf = async (uuid: string, principal = owner) =>
    (await mcpServersImplementations.get({ uuid }, principal)).data?.health;
  const kinds = async (principal = owner) =>
    (await attentionImplementations.get(principal)).items.map(
      ({ kind, subject }) => `${kind} ${subject.name}`,
    );
  const works = () => fs.writeFileSync(configuration, "");
  const fails = () => fs.rmSync(configuration, { force: true });

  beforeAll(async () => {
    fs.writeFileSync(program, SERVER);
    await secretsService.initialize();
    await new Promise<void>((resolve) =>
      webhook.listen(0, "127.0.0.1", resolve),
    );
    webhookUrl = `http://127.0.0.1:${(webhook.address() as AddressInfo).port}/secret-path-1234`;
  });
  beforeEach(async () => {
    await db.delete(schema.mcpServersTable);
    await db.delete(schema.namespacesTable);
    await db.delete(schema.usersTable);
    received.length = 0;
    webhookStatus = 200;
    works();
    owner = await createUser("editor");
    other = await createUser("editor");
  });
  afterAll(async () => {
    await db.delete(schema.mcpServersTable);
    await db.delete(schema.usersTable);
    await new Promise((resolve) => webhook.close(resolve));
    await pool.end();
    fs.rmSync(folder, { recursive: true });
  });

  it("says why a server failed, and that it works again once fixed", async () => {
    fails();
    const server = await createServer();
    expect(await healthOf(server.uuid)).toMatchObject({ status: "untested" });

    const params = await convertDbServerToParams(server);
    if (!params) throw new Error("no parameters");
    // Without the pauses of 5 seconds between attempts
    serverErrorTracker.setServerMaxAttempts(server.uuid, 1);
    expect(await connectMetaMcpClient(params)).toBeUndefined();
    await expect
      .poll(() => healthOf(server.uuid))
      .toMatchObject({
        status: "failing",
        lastError: expect.stringMatching(
          /exit code 3[^]*Missing configuration/,
        ),
      });
    expect(await kinds()).toEqual([`server_error ${server.name}`]);

    const failed = await mcpServersImplementations.test(server, owner);
    expect(failed.success).toBe(false);
    expect(failed.message).toContain("Missing configuration");

    works();
    expect(await mcpServersImplementations.test(server, owner)).toMatchObject({
      success: true,
      serverVersion: "demo 1.2.3",
      tools: [{ name: "read" }],
    });
    expect(await healthOf(server.uuid)).toMatchObject({
      status: "working",
      lastError: null,
    });
    expect(await kinds()).toEqual([]);
  });

  it("starts again a server MetaMCP had given up on", async () => {
    const server = await createServer();
    await db
      .update(schema.mcpServersTable)
      .set({ error_status: "ERROR" })
      .where(eq(schema.mcpServersTable.uuid, server.uuid));
    expect(await healthOf(server.uuid)).toMatchObject({
      status: "failing",
      disabled: true,
    });

    await mcpServersImplementations.test(server, owner);
    expect(await healthOf(server.uuid)).toMatchObject({
      status: "working",
      disabled: false,
    });
  });

  it("keeps the reason from people who can only use the server", async () => {
    const server = await createServer();
    await db.insert(schema.resourceSharesTable).values({
      mcp_server_uuid: server.uuid,
      user_id: other.userId,
      level: "use",
    });
    await serverHealth.failed(server.uuid, "token=secret");

    expect(await healthOf(server.uuid, other)).toMatchObject({
      status: "failing",
      lastError: null,
    });
    const refused = await mcpServersImplementations.test(server, other);
    expect(refused.message).toMatch(/^Access denied/);
    expect(await kinds(other)).toEqual([]);
  });

  it("refuses expired keys, and tells about the ones that expire", async () => {
    const create = (name: string, days: number | null) =>
      apiKeys.create({
        name,
        user_id: owner.userId,
        is_active: true,
        expires_at: days ? new Date(Date.now() + days * 86_400_000) : null,
      });
    const [forever, soon, late, past] = [
      await create("forever", null),
      await create("soon", 3),
      await create("late", 60),
      await create("past", -1),
    ];
    const valid = async ({ key }: { key: string }) =>
      (await apiKeys.validateApiKey(key)).valid;
    expect(await valid(forever)).toBe(true);
    expect(await valid(soon)).toBe(true);
    expect(await valid(late)).toBe(true);
    expect(await valid(past)).toBe(false);
    expect(await kinds()).toEqual([
      "api_key_expiry past",
      "api_key_expiry soon",
    ]);

    await apiKeys.markUsed(soon.uuid);
    const listed = await apiKeys.list({ userId: owner.userId });
    const used = listed.find(({ uuid }) => uuid === soon.uuid)?.last_used_at;
    expect(used).toBeInstanceOf(Date);
    await apiKeys.markUsed(soon.uuid);
    const again = await apiKeys.list({ userId: owner.userId });
    expect(again.find(({ uuid }) => uuid === soon.uuid)?.last_used_at).toEqual(
      used,
    );
  });

  describe("alerts", () => {
    const settings = (change = {}) => ({
      mail: false,
      kinds: ["server_error" as const],
      webhookUrl,
      language: "en",
      ...change,
    });

    it("tells the owner once, and again only for a new problem", async () => {
      await attentionImplementations.updateAlertSettings(settings(), owner);
      await attentionImplementations.updateAlertSettings(settings(), other);
      const server = await createServer();
      fails();
      await mcpServersImplementations.test(server, owner);

      await sendAlerts();
      await sendAlerts();
      expect(received).toMatchObject([
        { alerts: [{ kind: "server_error", subject: { uuid: server.uuid } }] },
      ]);
      // What it printed stays in MetaMCP
      expect(JSON.stringify(received)).not.toContain("Missing configuration");

      // Solved, then broken again the same day: known already
      works();
      await mcpServersImplementations.test(server, owner);
      await sendAlerts();
      expect(await attentionRepository.unresolvedAlerts(owner.userId)).toEqual(
        new Set(),
      );
      fails();
      await mcpServersImplementations.test(server, owner);
      await sendAlerts();
      expect(received).toHaveLength(1);

      // Another day, it is news
      await db
        .update(schema.sentAlertsTable)
        .set({ sent_at: new Date(Date.now() - 2 * 86_400_000) });
      await sendAlerts();
      expect(received).toHaveLength(2);
    });

    it("disturbs nobody for a server that works again by itself", async () => {
      await attentionImplementations.updateAlertSettings(settings(), owner);
      const server = await createServer();
      await serverHealth.failed(server.uuid, "Connection lost");
      await sendAlerts();
      expect(received).toEqual([]);
      expect(await healthOf(server.uuid)).toMatchObject({ status: "working" });
    });

    it("tries again when the message could not be sent", async () => {
      await attentionImplementations.updateAlertSettings(settings(), owner);
      const server = await createServer();
      fails();
      await mcpServersImplementations.test(server, owner);
      webhookStatus = 500;
      await sendAlerts();
      webhookStatus = 200;
      await sendAlerts();
      await sendAlerts();
      expect(received).toHaveLength(2);
    });

    it("keeps the address of the webhook to itself", async () => {
      const saved = await attentionImplementations.updateAlertSettings(
        settings(),
        owner,
      );
      expect(saved.webhookPreview).toMatch(
        /^http:\/\/127\.0\.0\.1:\d+\/…1234$/,
      );
      const { rows } = await pool.query(
        "select webhook_url from alert_settings",
      );
      expect(rows[0].webhook_url).not.toContain("127.0.0.1");

      // Left out: unchanged. Null: removed
      expect(await attentionImplementations.testAlert(owner)).toEqual({
        mail: null,
        webhook: { sent: true },
      });
      await attentionImplementations.updateAlertSettings(
        settings({ webhookUrl: undefined }),
        owner,
      );
      expect((await attentionImplementations.testAlert(owner)).webhook).toEqual(
        {
          sent: true,
        },
      );
      const removed = await attentionImplementations.updateAlertSettings(
        settings({ webhookUrl: null }),
        owner,
      );
      expect(removed.webhookPreview).toBeNull();
    });

    it("refuses a webhook to people who may not add servers", async () => {
      await expect(
        attentionImplementations.updateAlertSettings(settings(), {
          ...owner,
          capabilities: [],
        }),
      ).rejects.toThrow(/^Access denied/);
    });
  });
});
