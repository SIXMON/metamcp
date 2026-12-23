/** Server templates against a real database; no server is started. */
import type { AccessPrincipal, ServerTemplateInput } from "@repo/zod-types";
import { eq, sql } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// Connections are not what is tested here
vi.mock("../lib/metamcp/server-changed", () => ({
  applyServerConfiguration: vi.fn(async () => undefined),
}));
vi.mock("../lib/metamcp/mcp-server-pool", () => ({
  mcpServerPool: {
    ensureIdleSessionForNewServer: vi.fn(async () => undefined),
    cleanupIdleSession: vi.fn(async () => undefined),
  },
}));
vi.mock("../lib/mcp-updates/registries", async (original) => ({
  ...(await original<typeof import("../lib/mcp-updates/registries")>()),
  fetchPackage: vi.fn(async () => ({
    releases: ["1.1.0", "1.0.0"].map((version) => ({
      version,
      publishedAt: new Date("2026-01-01"),
      prerelease: false,
      withdrawn: false,
    })),
    latest: "1.1.0",
    withdrawn: new Map(),
    repositoryUrl: null,
  })),
  fetchAdvisories: vi.fn(async () => []),
}));

describe.skipIf(!process.env.DATABASE_URL)(
  "server templates (integration)",
  async () => {
    const { db, pool } = await import("../db/index");
    const schema = await import("../db/schema");
    const { mcpServersRepository, oauthSessionsRepository } =
      await import("../db/repositories");
    const { mcpServerUpdatesRepository } =
      await import("../db/repositories/mcp-server-updates.repo");
    const { usersRepository } = await import("../db/repositories/users.repo");
    const { accessService } = await import("../lib/access/access.service");
    const { secretsService } = await import("../lib/secrets/secrets.service");
    const { applyServerConfiguration } =
      await import("../lib/metamcp/server-changed");
    const { mcpUpdates } = await import("../lib/mcp-updates/update.service");
    const { mcpServersImplementations: servers } =
      await import("./mcp-servers.impl");
    const { mcpUpdatesImplementations: updates } =
      await import("./mcp-updates.impl");
    const { serverTemplatesImplementations: templates } =
      await import("./server-templates.impl");

    let seq = 0;
    let admin: AccessPrincipal;
    let editor: AccessPrincipal;
    let viewer: AccessPrincipal;

    async function createUser(role: "admin" | "editor" | "viewer") {
      const id = `template-${role}-${++seq}-${Date.now()}`;
      await db.insert(schema.usersTable).values({
        id,
        name: id,
        email: `${id}@example.com`,
        emailVerified: true,
        role,
      });
      accessService.invalidateAll();
      const principal = await accessService.getPrincipal(id);
      if (!principal) throw new Error("no principal");
      return principal;
    }

    const grafana = (
      changes: Partial<ServerTemplateInput> = {},
    ): ServerTemplateInput => ({
      name: "Grafana",
      description: null,
      type: "STDIO",
      command: "npx",
      args: ["-y", "grafana-mcp@1.0.0", "--org={{ORG}}"],
      env: { GRAFANA_URL: "{{GRAFANA_URL}}", TOKEN: "{{TOKEN}}" },
      url: null,
      bearerToken: null,
      headers: {},
      forward_headers: {},
      variables: [
        { name: "ORG", description: "", secret: false, optional: true },
      ],
      ...changes,
    });
    const hosted = (
      changes: Partial<ServerTemplateInput> = {},
    ): ServerTemplateInput =>
      grafana({
        type: "STREAMABLE_HTTP",
        command: null,
        args: [],
        env: {},
        url: "https://{{HOST}}/mcp",
        bearerToken: "{{TOKEN}}",
        variables: [],
        ...changes,
      });

    async function make(
      template: ServerTemplateInput,
      principal = editor,
      options: { organisation?: boolean; serverUuids?: string[] } = {},
    ) {
      const result = await templates.create(
        { template, organisation: false, serverUuids: [], ...options },
        principal,
      );
      if (!result.uuid) throw new Error(result.message);
      return { ...result, uuid: result.uuid };
    }
    const from = (
      template_uuid: string,
      template_values: Record<string, string>,
      principal = editor,
      user_id?: string | null,
    ) =>
      servers.create(
        {
          name: `made${++seq}`,
          type: "STDIO",
          template_uuid,
          template_values,
          ...(user_id !== undefined && { user_id }),
        },
        principal,
      );
    async function made(...args: Parameters<typeof from>) {
      const { data, message } = await from(...args);
      if (!data) throw new Error(message);
      return data.uuid;
    }
    const values = { GRAFANA_URL: "https://a.example", TOKEN: "s3cret" };
    const stored = async (uuid: string) => {
      const server = await mcpServersRepository.findByUuid(uuid);
      if (!server) throw new Error("no server");
      return server;
    };

    beforeAll(async () => {
      await secretsService.initialize();
    });
    beforeEach(async () => {
      [admin, editor, viewer] = await Promise.all([
        createUser("admin"),
        createUser("editor"),
        createUser("viewer"),
      ]);
      // What the role may do is a setting: said here, not assumed
      editor = {
        ...editor,
        capabilities: [
          ...new Set([
            ...editor.capabilities,
            "mcp_servers.create" as const,
            "mcp_servers.create_stdio" as const,
          ]),
        ],
      };
      vi.mocked(applyServerConfiguration).mockClear();
    });
    afterAll(async () => {
      await db.execute(sql`delete from users where id like 'template-%'`);
      await db.execute(
        sql`delete from mcp_servers where name like 'made%' or name like 'own%'`,
      );
      await db.execute(sql`delete from mcp_server_templates`);
      await pool.end();
    });

    /** Without the right to run commands of their own. */
    const withoutStdio = (principal: AccessPrincipal): AccessPrincipal => ({
      ...principal,
      capabilities: ["mcp_servers.create"],
    });

    it("makes servers, and changes them all together", async () => {
      const template = await make(grafana());
      const a = await made(template.uuid, values);
      const b = await made(template.uuid, { ...values, ORG: "2" });
      expect(await stored(a)).toMatchObject({
        command: "npx",
        args: ["-y", "grafana-mcp@1.0.0"],
        env: { GRAFANA_URL: "https://a.example", TOKEN: "s3cret" },
        template_uuid: template.uuid,
        template_values: values,
      });
      expect((await stored(b)).args).toContain("--org=2");

      const updated = await templates.update(
        {
          uuid: template.uuid,
          template: grafana({
            args: ["-y", "grafana-mcp@1.1.0", "--org={{ORG}}"],
          }),
        },
        editor,
      );
      expect(updated).toMatchObject({ updated: 2, leftOut: [] });
      expect((await stored(a)).args).toEqual(["-y", "grafana-mcp@1.1.0"]);
      expect(applyServerConfiguration).toHaveBeenCalledTimes(2);

      // The name of the template does not restart anything
      await templates.update(
        {
          uuid: template.uuid,
          template: grafana({
            name: "Renamed",
            args: ["-y", "grafana-mcp@1.1.0", "--org={{ORG}}"],
          }),
        },
        editor,
      );
      expect(applyServerConfiguration).toHaveBeenCalledTimes(2);
    });

    it("encrypts what it stores", async () => {
      const template = await make(grafana({ env: { A: "visible-in-env" } }));
      const server = await made(template.uuid, {});
      await made((await make(grafana())).uuid, {
        ...values,
        TOKEN: "visible-in-values",
      });
      const { rows } = await db.execute(
        sql`select args::text || env::text as text from mcp_server_templates
            union all select template_values::text from mcp_servers`,
      );
      expect(server).toBeTruthy();
      expect(rows.length).toBeGreaterThan(2);
      expect(JSON.stringify(rows)).not.toContain("visible-in");
      expect(JSON.stringify(rows)).not.toContain("grafana-mcp");
    });

    it("leaves a server as it is while it lacks a value", async () => {
      const template = await make(grafana());
      const server = await made(template.uuid, values);
      const changed = grafana({ env: { ...grafana().env, NEW: "{{NEW}}" } });
      const { updated, leftOut } = await templates.update(
        { uuid: template.uuid, template: changed },
        editor,
      );
      expect(updated).toBe(0);
      expect(leftOut).toMatchObject([
        { uuid: server, reason: "Values are missing: NEW." },
      ]);
      expect((await stored(server)).env).toEqual(values);
      const { data } = await servers.get({ uuid: server }, editor);
      expect(data?.template?.missing).toEqual(["NEW"]);

      // The form of the server gives the value it lacked
      const { name } = await stored(server);
      const result = await servers.update(
        {
          uuid: server,
          name,
          type: "STDIO",
          command: "sh",
          args: ["-c", "anything"],
          template_values: { ...values, NEW: "x" },
        },
        editor,
      );
      expect(result.success).toBe(true);
      expect(await stored(server)).toMatchObject({
        command: "npx",
        args: ["-y", "grafana-mcp@1.0.0"],
        env: { ...values, NEW: "x" },
      });
    });

    it("refuses a server without its values", async () => {
      const template = await make(grafana());
      const result = await from(template.uuid, { TOKEN: "t" });
      expect(result).toMatchObject({
        success: false,
        message: "Values are missing: GRAFANA_URL.",
      });
    });

    it("keeps personal templates to their owner", async () => {
      const template = await make(grafana());
      const visible = async (principal: AccessPrincipal) =>
        (await templates.list(principal)).some(
          ({ uuid }) => uuid === template.uuid,
        );
      expect(await visible(editor)).toBe(true);
      // Administrators included, like personal servers
      expect(await visible(admin)).toBe(false);
      expect((await from(template.uuid, values, admin)).message).toBe(
        "Server template not found",
      );
      await expect(
        templates.update({ uuid: template.uuid, template: grafana() }, admin),
      ).rejects.toThrow("not found");
      await expect(
        templates.delete({ uuid: template.uuid }, admin),
      ).rejects.toThrow("not found");
    });

    it("lets people add the organisation's STDIO servers, not others", async () => {
      const shared = await make(grafana(), admin, { organisation: true });
      const member = withoutStdio(editor);

      const [listed] = (await templates.list(member)).filter(
        ({ uuid }) => uuid === shared.uuid,
      );
      expect(listed).toMatchObject({
        canUse: true,
        canManage: false,
        config: null,
      });

      const server = await made(shared.uuid, values, member);
      expect((await stored(server)).user_id).toBe(member.userId);

      // The values fill in the command, they do not extend it
      expect(
        await from(shared.uuid, { ...values, TOKEN: "${HOME}" }, member),
      ).toMatchObject({ success: false });
      const positional = await make(
        grafana({ args: ["{{WHAT}}", "grafana-mcp"], env: {}, variables: [] }),
        admin,
        { organisation: true },
      );
      expect(
        await from(positional.uuid, { WHAT: "--registry=http://x" }, member),
      ).toMatchObject({ success: false });

      // Whatever they make together counts, not each value on its own
      const optional = (name: string) => ({
        name,
        description: "",
        secret: false,
        optional: true,
      });
      const joined = await make(
        grafana({
          args: ["{{SCOPE}}{{NAME}}", "--log=${LEVEL}"],
          env: { HOST_VALUE: "{{A}}{{B}}", OWN: "${OWN}" },
          variables: ["SCOPE", "A", "B"].map(optional),
        }),
        admin,
        { organisation: true },
      );
      const refusals: Record<string, string>[] = [
        { NAME: "--registry=http://x" },
        { NAME: "mcp", A: "$", B: "{HOME}" },
      ];
      for (const refused of refusals) {
        expect(await from(joined.uuid, refused, member)).toMatchObject({
          success: false,
        });
      }
      await made(joined.uuid, { SCOPE: "@a/", NAME: "-b", A: "x" }, member);

      // Nor can the server be turned into something else
      const { name } = await stored(server);
      await servers.update(
        {
          uuid: server,
          name,
          type: "STDIO",
          command: "sh",
          args: ["-c", "id"],
        },
        member,
      );
      expect((await stored(server)).command).toBe("npx");
      expect((await templates.detach({ uuid: server }, member)).success).toBe(
        true,
      );
      expect(
        await servers.update(
          {
            uuid: server,
            name,
            type: "STDIO",
            command: "sh",
            args: ["-c", "id"],
          },
          member,
        ),
      ).toMatchObject({ success: false });

      // No template of one's own without the permission either
      expect(
        await templates.create(
          { template: grafana(), organisation: false, serverUuids: [] },
          member,
        ),
      ).toMatchObject({ success: false });
      // And nobody but administrators makes one for everyone
      expect(
        await templates.create(
          { template: grafana(), organisation: true, serverUuids: [] },
          editor,
        ),
      ).toMatchObject({ success: false });
    });

    it("only judges the values that change", async () => {
      const shared = await make(
        grafana({ args: ["{{WHAT}}"], env: {}, variables: [] }),
        admin,
        { organisation: true },
      );
      const server = await made(shared.uuid, { WHAT: "--verbose" }, admin);
      await db.insert(schema.resourceSharesTable).values({
        mcp_server_uuid: server,
        user_id: editor.userId,
        level: "edit",
      });
      accessService.invalidateAll();
      const { name } = await stored(server);
      const save = (description: string, values: Record<string, string>) =>
        servers.update(
          {
            uuid: server,
            name,
            type: "STDIO",
            description,
            template_values: values,
          },
          withoutStdio(editor),
        );
      expect(await save("renamed", { WHAT: "--verbose" })).toMatchObject({
        success: true,
      });
      expect(await save("changed", { WHAT: "--other" })).toMatchObject({
        success: false,
      });

      // A value asked for since does not prevent it either
      await templates.update(
        {
          uuid: shared.uuid,
          template: grafana({
            args: ["{{WHAT}}", "{{MORE}}"],
            env: {},
            variables: [],
          }),
        },
        admin,
      );
      expect(
        await save("again", { WHAT: "--verbose", MORE: "" }),
      ).toMatchObject({ success: true });
      expect(await stored(server)).toMatchObject({
        description: "again",
        args: ["--verbose"],
      });
    });

    it("refuses those who may not add servers", async () => {
      const shared = await make(hosted(), admin, { organisation: true });
      const reader = { ...viewer, capabilities: [] };
      expect(
        await from(shared.uuid, { HOST: "a.example", TOKEN: "t" }, reader),
      ).toMatchObject({ success: false });
      const [listed] = (await templates.list(reader)).filter(
        ({ uuid }) => uuid === shared.uuid,
      );
      expect(listed.canUse).toBe(false);
    });

    it("makes a template out of existing servers", async () => {
      const own = async (name: string, url: string, version: string) => {
        const { data, message } = await servers.create(
          {
            name: `own-${name}-${++seq}`,
            type: "STDIO",
            command: "npx",
            args: ["-y", `grafana-mcp@${version}`],
            env: { GRAFANA_URL: url, TOKEN: `token-${name}` },
          },
          editor,
        );
        if (!data) throw new Error(message);
        return data.uuid;
      };
      const home = await own("home", "https://home.example", "1.0.0");
      const work = await own("work", "https://work.example", "1.1.0");
      const foreign = await createUser("editor");

      expect(
        await templates.draft({ serverUuids: [home] }, foreign),
      ).toMatchObject({ success: false });
      const draft = await templates.draft(
        { serverUuids: [home, work] },
        editor,
      );
      if (!draft.success) throw new Error(draft.message);
      expect(draft.template.name).toBe("own");
      expect(draft.servers.map(({ changes }) => changes)).toEqual([
        ["args"],
        [],
      ]);

      vi.mocked(applyServerConfiguration).mockClear();
      const template = await make(draft.template, editor, {
        serverUuids: [home, work],
      });
      // Only the one whose version changes is started again
      expect(template).toMatchObject({ updated: 1, leftOut: [] });
      expect(applyServerConfiguration).toHaveBeenCalledTimes(1);
      expect(await stored(home)).toMatchObject({
        args: ["-y", "grafana-mcp@1.1.0"],
        env: { GRAFANA_URL: "https://home.example", TOKEN: "token-home" },
        template_uuid: template.uuid,
      });
      expect((await stored(work)).template_uuid).toBe(template.uuid);

      const again = await templates.attach(
        { uuid: template.uuid, serverUuids: [home] },
        editor,
      );
      expect(again.leftOut).toMatchObject([{ uuid: home }]);
    });

    it("lets servers go on when the template is deleted or left", async () => {
      const template = await make(grafana());
      const a = await made(template.uuid, values);
      const b = await made(template.uuid, values);
      await templates.detach({ uuid: a }, editor);
      await templates.delete({ uuid: template.uuid }, editor);
      for (const uuid of [a, b]) {
        expect(await stored(uuid)).toMatchObject({
          command: "npx",
          env: values,
          template_uuid: null,
          template_values: {},
        });
      }
    });

    it("does not let someone's template decide for another owner", async () => {
      const template = await make(hosted(), admin);
      const server = await made(
        template.uuid,
        { HOST: "a.example", TOKEN: "t" },
        admin,
      );
      const { name } = await stored(server);
      expect(
        await from(
          template.uuid,
          { HOST: "a", TOKEN: "t" },
          admin,
          editor.userId,
        ),
      ).toMatchObject({ success: false });

      await servers.update(
        {
          uuid: server,
          name,
          type: "STREAMABLE_HTTP",
          url: "https://ignored.example",
          user_id: editor.userId,
        },
        admin,
      );
      expect(await stored(server)).toMatchObject({
        user_id: editor.userId,
        url: "https://a.example/mcp",
        template_uuid: null,
        template_values: {},
      });
    });

    it("follows or loses the templates of a deleted user", async () => {
      const setUp = async () => {
        const user = await createUser("admin");
        const template = await make(hosted(), user);
        const server = await made(
          template.uuid,
          { HOST: "a.example", TOKEN: "t" },
          user,
        );
        return { user, template, server };
      };
      const toPerson = await setUp();
      await usersRepository.deleteWithTransfer(toPerson.user.userId, {
        mode: "owner",
        ownerId: editor.userId,
      });
      expect((await stored(toPerson.server)).template_uuid).toBe(
        toPerson.template.uuid,
      );
      expect((await templates.list(editor)).map(({ uuid }) => uuid)).toContain(
        toPerson.template.uuid,
      );

      const toOrganisation = await setUp();
      await usersRepository.deleteWithTransfer(toOrganisation.user.userId, {
        mode: "owner",
        ownerId: null,
      });
      expect(await stored(toOrganisation.server)).toMatchObject({
        user_id: null,
        url: "https://a.example/mcp",
        template_uuid: null,
        template_values: {},
      });
    });

    it("forgets the tokens of the former address", async () => {
      const template = await make(hosted());
      const server = await made(template.uuid, {
        HOST: "a.example",
        TOKEN: "t",
      });
      await oauthSessionsRepository.upsert({
        mcp_server_uuid: server,
        tokens: { access_token: "secret", token_type: "Bearer" },
      });
      await templates.update(
        {
          uuid: template.uuid,
          template: hosted({ url: "https://{{HOST}}/other" }),
        },
        editor,
      );
      expect(
        await oauthSessionsRepository.findByMcpServerUuid(server),
      ).toBeTruthy();
      await templates.update(
        {
          uuid: template.uuid,
          template: hosted({ url: "https://proxy.example/{{HOST}}" }),
        },
        editor,
      );
      expect(
        await oauthSessionsRepository.findByMcpServerUuid(server),
      ).toBeUndefined();
    });

    it("shows no value to people the server is only shared with", async () => {
      const template = await make(grafana());
      const server = await made(template.uuid, values);
      const reader = await createUser("viewer");
      await db.insert(schema.resourceSharesTable).values({
        mcp_server_uuid: server,
        user_id: reader.userId,
        level: "use",
      });
      accessService.invalidateAll();
      const { data } = await servers.get({ uuid: server }, reader);
      expect(data?.secretsRedacted).toBe(true);
      expect(JSON.stringify(data)).not.toContain("s3cret");
      expect(data?.template?.canManage).toBe(false);
    });

    it("updates the version of all the servers of a template", async () => {
      const template = await make(grafana());
      const a = await made(template.uuid, values);
      const b = await made(template.uuid, { ...values, ORG: "2" });
      await updates.setPolicy({ uuid: a, policy: "auto" }, editor);
      expect(
        (await mcpServerUpdatesRepository.findByServerUuid(b))?.policy,
      ).toBe("auto");
      // One that comes later is updated with them, so it follows the policy
      const c = await made(template.uuid, values);
      expect(
        (await mcpServerUpdatesRepository.findByServerUuid(c))?.policy,
      ).toBe("auto");

      const result = await updates.startUpdate(
        { uuid: a, version: "1.1.0", withoutTrial: true },
        editor,
      );
      expect(result).toEqual({ success: true });
      await vi.waitFor(() =>
        expect(mcpUpdates.jobOf(a)?.state).toBe("succeeded"),
      );
      expect((await stored(b)).args).toEqual([
        "-y",
        "grafana-mcp@1.1.0",
        "--org=2",
      ]);
      expect((await stored(c)).args).toContain("grafana-mcp@1.1.0");
      const [shared] = (await templates.list(editor)).filter(
        ({ uuid }) => uuid === template.uuid,
      );
      expect(shared.config?.args).toEqual([
        "-y",
        "grafana-mcp@1.1.0",
        "--org={{ORG}}",
      ]);
      const { events } = await updates.get({ uuid: b }, editor);
      expect(events[0]).toMatchObject({
        kind: "updated",
        fromVersion: "1.0.0",
        toVersion: "1.1.0",
      });
    });

    it("changes no server when the one updated cannot follow", async () => {
      const template = await make(grafana());
      const a = await made(template.uuid, values);
      const b = await made(template.uuid, { ...values, EXTRA: "x" });
      await templates.update(
        {
          uuid: template.uuid,
          template: grafana({
            env: { ...grafana().env, EXTRA: "{{EXTRA}}" },
          }),
        },
        editor,
      );
      const { name } = await stored(b);
      await servers.update(
        {
          uuid: b,
          name,
          type: "STDIO",
          template_values: { ...values, EXTRA: "x" },
        },
        editor,
      );
      const update = async (uuid: string) => {
        await updates.startUpdate(
          { uuid, version: "1.1.0", withoutTrial: true },
          editor,
        );
        return vi.waitFor(() => {
          const job = mcpUpdates.jobOf(uuid);
          if (!job || job.state === "running") throw new Error("running");
          return job;
        });
      };
      expect(await update(a)).toMatchObject({
        state: "failed",
        error: "Values are missing: EXTRA.",
      });
      expect((await stored(b)).args).toContain("grafana-mcp@1.0.0");
      expect(await update(b)).toMatchObject({ state: "succeeded" });
      expect((await stored(b)).args).toContain("grafana-mcp@1.1.0");
    });

    it("keeps a value saved while the version is updated", async () => {
      const template = await make(grafana());
      const [a, b] = [
        await made(template.uuid, values),
        await made(template.uuid, values),
      ];
      // While the first one is started again
      vi.mocked(applyServerConfiguration).mockImplementationOnce(
        async ({ uuid }) => {
          const other = uuid === a ? b : a;
          const { name } = await stored(other);
          await servers.update(
            {
              uuid: other,
              name,
              type: "STDIO",
              template_values: { ...values, TOKEN: "renewed" },
            },
            editor,
          );
        },
      );
      await updates.startUpdate(
        { uuid: a, version: "1.1.0", withoutTrial: true },
        editor,
      );
      await vi.waitFor(() =>
        expect(mcpUpdates.jobOf(a)?.state).toBe("succeeded"),
      );
      const tokens = [(await stored(a)).env.TOKEN, (await stored(b)).env.TOKEN];
      expect(tokens.sort()).toEqual(["renewed", "s3cret"]);
    });

    it("does not install a version held for another server of the template", async () => {
      const template = await make(grafana());
      const a = await made(template.uuid, values);
      const b = await made(template.uuid, values);
      await updates.setPolicy({ uuid: a, policy: "auto" }, editor);
      await mcpServerUpdatesRepository.save(a, { held_version: "1.1.0" });
      await updates.check({ uuid: b }, editor);
      expect(mcpUpdates.jobOf(b)).toBeUndefined();
      expect(
        (await mcpServerUpdatesRepository.findByServerUuid(a))?.held_version,
      ).toBe("1.1.0");
    });

    it("leaves the version of the organisation's servers to administrators", async () => {
      const shared = await make(grafana(), admin, { organisation: true });
      const server = await made(shared.uuid, values);
      const version = await updates.get({ uuid: server }, editor);
      expect(version).toMatchObject({
        canUpdate: false,
        template: { name: "Grafana", serverCount: 1 },
      });
      await expect(
        updates.startUpdate(
          { uuid: server, version: "1.1.0", withoutTrial: true },
          editor,
        ),
      ).rejects.toThrow("its template");
    });

    it("re-encrypts templates and values when the key changes", async () => {
      const template = await make(grafana());
      const server = await made(template.uuid, values);
      await db
        .update(schema.mcpServerTemplatesTable)
        .set({ args: sql`array['clear']` })
        .where(eq(schema.mcpServerTemplatesTable.uuid, template.uuid));
      await db.execute(
        sql`update mcp_servers set template_values = '{"TOKEN":"clear"}' where uuid = ${server}`,
      );
      expect((await secretsService.getStatus()).plaintextValues).toBe(2);
      await secretsService.sweep();
      expect((await secretsService.getStatus()).plaintextValues).toBe(0);
      expect((await stored(server)).template_values).toEqual({
        TOKEN: "clear",
      });
    });
  },
);
