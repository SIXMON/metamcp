/**
 * Signing in, from the HTTP request to the database: email / password and SSO
 * against a small OpenID Connect provider.
 * Run with: INTEGRATION_DATABASE_URL=... pnpm --filter backend test:integration
 */
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { eq, sql } from "drizzle-orm";
import express from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { codeFor } from "../test/authenticator-app";
import {
  type FakeIdentity,
  FakeOidcProvider,
} from "../test/fake-oidc-provider";
import { FakeSmtpServer } from "../test/fake-smtp-server";

const APP_URL = "http://localhost:12008";
const hasDatabase = Boolean(process.env.DATABASE_URL);

const ALICE: FakeIdentity = {
  sub: "idp-alice",
  email: "alice@example.com",
  email_verified: true,
  name: "Alice",
};

/** What must be there for the test to make sense. */
function present<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Nothing was found");
  return value;
}

describe.skipIf(!hasDatabase)("Signing in (integration)", async () => {
  const provider = new FakeOidcProvider();
  await provider.start();
  // auth.ts reads the provider's settings when it is loaded
  process.env.OIDC_CLIENT_ID = provider.clientId;
  process.env.OIDC_CLIENT_SECRET = provider.clientSecret;
  process.env.OIDC_DISCOVERY_URL = provider.discoveryUrl;
  const smtp = new FakeSmtpServer();
  process.env.SMTP_URL = await smtp.start();

  const { db, pool } = await import("../db/index");
  const schema = await import("../db/schema");
  const { accessSettings, clearAccessSettingsCache } =
    await import("../lib/access/access-settings");
  const { accessService } = await import("../lib/access/access.service");
  const { configService } = await import("../lib/config.service");
  const { groupsRepository } = await import("../db/repositories/groups.repo");
  const { adminImplementations } = await import("../trpc/admin.impl");
  const { accountImplementations } = await import("../trpc/account.impl");
  const { initializeEnvironmentConfiguration } =
    await import("../lib/bootstrap.service");

  let authRouter: express.Router;
  let server: Server;
  let origin: string;

  /** A browser with its cookies, that does not follow redirects by itself */
  function newBrowser() {
    const cookies = new Map<string, string>();
    const request = async (path: string, body?: unknown) => {
      const response = await fetch(origin + path, {
        method: body ? "POST" : "GET",
        redirect: "manual",
        headers: {
          origin: APP_URL,
          "content-type": "application/json",
          cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      for (const line of response.headers.getSetCookie()) {
        const [pair] = line.split(";");
        const at = pair.indexOf("=");
        cookies.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return response;
    };
    return {
      request,
      async startSso() {
        const response = await request("/api/auth/sign-in/social", {
          provider: "oidc",
          callbackURL: "/mcp-servers",
        });
        const answer = (await response.json()) as { url?: string };
        return { status: response.status, url: answer.url ?? "" };
      },
      /** The whole round trip: where the browser ends up */
      async signInWithSso(identity: FakeIdentity) {
        const { url } = await this.startSso();
        const back = provider.approve(url, identity);
        const response = await request(back.pathname + back.search);
        return response.headers.get("location") ?? `status ${response.status}`;
      },
      async sessionUser() {
        const response = await request("/api/auth/get-session");
        const session = (await response.json()) as {
          user?: { id: string; email: string };
        } | null;
        return session?.user ?? null;
      },
    };
  }

  const accountsOf = (email: string) =>
    db
      .select({
        userId: schema.accountsTable.userId,
        providerId: schema.accountsTable.providerId,
        accountId: schema.accountsTable.accountId,
      })
      .from(schema.accountsTable)
      .innerJoin(
        schema.usersTable,
        eq(schema.usersTable.id, schema.accountsTable.userId),
      )
      .where(eq(schema.usersTable.email, email));

  /** A user as earlier versions left them in the database */
  async function existingUser(input: {
    id: string;
    email: string;
    emailVerified?: boolean;
    disabled?: boolean;
    role?: "admin";
    accounts?: { providerId: string; accountId: string }[];
  }) {
    const { accounts = [], ...user } = input;
    await db.insert(schema.usersTable).values({ name: user.id, ...user });
    for (const account of accounts) {
      await db.insert(schema.accountsTable).values({
        id: `${account.providerId}-${account.accountId}`,
        userId: user.id,
        ...account,
      });
    }
  }

  beforeAll(async () => {
    ({ default: authRouter } = await import("./auth"));
    const { httpRateLimit } =
      await import("@/middleware/rate-limits.middleware");
    const app = express();
    app.use(httpRateLimit);
    app.use(express.json());
    app.use((req, res, next) => authRouter(req, res, next));
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    provider.reset();
    smtp.mails.length = 0;
    await db.execute(
      sql`TRUNCATE TABLE group_members, sessions, accounts, verifications, users, config RESTART IDENTITY CASCADE`,
    );
    await db.execute(sql`DELETE FROM groups WHERE system_key IS NULL`);
    await groupsRepository.ensureSystemGroups();
    accessService.invalidateAll();
    clearAccessSettingsCache();
    // The first account ever created is an administrator: not under test
    await existingUser({
      id: "root",
      email: "root@example.com",
      role: "admin",
    });
  });

  afterAll(async () => {
    await new Promise((resolve) => server?.close(resolve));
    await provider.stop();
    await smtp.stop();
    await pool.end();
  });

  describe("with SSO", () => {
    it("creates the account and signs in", async () => {
      const browser = newBrowser();
      expect(await browser.signInWithSso(ALICE)).toBe("/mcp-servers");
      expect(await browser.sessionUser()).toMatchObject({
        email: ALICE.email,
      });
      expect(await accountsOf(ALICE.email)).toEqual([
        expect.objectContaining({ providerId: "oidc", accountId: ALICE.sub }),
      ]);
    });

    it("sends the callback address that providers already know", async () => {
      const { url } = await newBrowser().startSso();
      expect(new URL(url).searchParams.get("redirect_uri")).toBe(
        `${APP_URL}/api/auth/oauth2/callback/oidc`,
      );
    });

    it("finds the account created by an earlier version", async () => {
      await existingUser({
        id: "alice",
        email: ALICE.email,
        accounts: [{ providerId: "oidc", accountId: ALICE.sub }],
      });
      const browser = newBrowser();
      expect(await browser.signInWithSso(ALICE)).toBe("/mcp-servers");
      expect(await browser.sessionUser()).toMatchObject({ id: "alice" });
      expect(await accountsOf(ALICE.email)).toHaveLength(1);
    });

    it("finds it by its subject when the address changed since", async () => {
      await existingUser({
        id: "alice",
        email: "alice@old.example.com",
        accounts: [{ providerId: "oidc", accountId: ALICE.sub }],
      });
      const browser = newBrowser();
      expect(await browser.signInWithSso(ALICE)).toBe("/mcp-servers");
      expect(await browser.sessionUser()).toMatchObject({ id: "alice" });
    });

    it("finds it when the provider's own id was stored instead of the subject", async () => {
      // Userinfo answers with an `id`, and the ID token has no profile
      provider.thinIdToken = true;
      provider.extraUserInfo = { id: 4242 };
      await existingUser({
        id: "alice",
        email: ALICE.email,
        accounts: [{ providerId: "oidc", accountId: "4242" }],
      });
      const browser = newBrowser();
      expect(await browser.signInWithSso(ALICE)).toBe("/mcp-servers");
      expect(await browser.sessionUser()).toMatchObject({ id: "alice" });
      expect(await accountsOf(ALICE.email)).toHaveLength(1);
    });

    it("links a local account only when its address is verified", async () => {
      const password = { providerId: "credential", accountId: "alice" };
      await existingUser({
        id: "alice",
        email: ALICE.email,
        accounts: [password],
      });
      expect(await newBrowser().signInWithSso(ALICE)).toBe(
        `${APP_URL}/login?error=account_not_linked`,
      );
      expect(await accountsOf(ALICE.email)).toHaveLength(1);

      await db
        .update(schema.usersTable)
        .set({ emailVerified: true })
        .where(eq(schema.usersTable.id, "alice"));
      const browser = newBrowser();
      expect(await browser.signInWithSso(ALICE)).toBe("/mcp-servers");
      expect(await browser.sessionUser()).toMatchObject({ id: "alice" });
      expect(await accountsOf(ALICE.email)).toHaveLength(2);
    });

    it("applies the group mapping", async () => {
      const [group] = await db
        .insert(schema.groupsTable)
        .values({ name: "Developers", oidc_groups: ["dev"] })
        .returning();
      await newBrowser().signInWithSso({ ...ALICE, groups: ["dev"] });
      const [{ userId }] = await accountsOf(ALICE.email);
      const memberships = await groupsRepository.getMembershipsForUser(userId);
      expect(memberships.map((entry) => entry.groupUuid)).toContain(group.uuid);
    });

    describe("tells the login page why it refuses", () => {
      const refusal = async (identity = ALICE) => {
        const location = await newBrowser().signInWithSso(identity);
        const url = new URL(location, APP_URL);
        expect(url.origin + url.pathname).toBe(`${APP_URL}/login`);
        return url.searchParams.get("error");
      };

      it("new accounts are turned off", async () => {
        await configService.setSsoSignupDisabled(true);
        expect(await refusal()).toBe("sso_signup_disabled");
        expect(await accountsOf(ALICE.email)).toHaveLength(0);
      });

      it("a new user has none of the required groups", async () => {
        await accessSettings.setOidcSettings({ requireGroupMatch: true });
        expect(await refusal({ ...ALICE, groups: ["other"] })).toBe(
          "sso_no_matching_group",
        );
        expect(await accountsOf(ALICE.email)).toHaveLength(0);
      });

      it("an existing user lost the required groups", async () => {
        await existingUser({
          id: "alice",
          email: ALICE.email,
          accounts: [{ providerId: "oidc", accountId: ALICE.sub }],
        });
        await accessSettings.setOidcSettings({ requireGroupMatch: true });
        expect(await refusal({ ...ALICE, groups: ["other"] })).toBe(
          "sso_no_matching_group",
        );
      });

      it("the account is disabled", async () => {
        await existingUser({
          id: "alice",
          email: ALICE.email,
          disabled: true,
          accounts: [{ providerId: "oidc", accountId: ALICE.sub }],
        });
        expect(await refusal()).toBe("account_disabled");
      });
    });

    it.each([
      ["signed with an unknown key", { signedWith: "unknown key" }],
      ["signed with the client secret", { signedWith: "client secret" }],
      ["of another issuer", { tokenIssuer: "https://idp.example.com" }],
      ["issued for another sign-in", { wrongNonce: true }],
    ] as const)("refuses an ID token %s", async (_label, fault) => {
      Object.assign(provider, fault);
      expect(await newBrowser().signInWithSso(ALICE)).toBe(
        `${APP_URL}/login?error=unable_to_get_user_info`,
      );
      expect(await accountsOf(ALICE.email)).toHaveLength(0);
    });

    it("refuses an answer that this browser did not ask for", async () => {
      const { url } = await newBrowser().startSso();
      const back = provider.approve(url, ALICE);
      const other = newBrowser();
      await other.request(back.pathname + back.search);
      expect(await other.sessionUser()).toBeNull();
      expect(await accountsOf(ALICE.email)).toHaveLength(0);
    });

    it("does not take an ID token instead of the round trip", async () => {
      const browser = newBrowser();
      const response = await browser.request("/api/auth/sign-in/social", {
        provider: "oidc",
        idToken: { token: provider.idToken(ALICE) },
      });
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(await browser.sessionUser()).toBeNull();
      expect(await accountsOf(ALICE.email)).toHaveLength(0);
    });
  });

  it("keeps working when the provider is down as MetaMCP starts", async () => {
    provider.offline = true;
    vi.resetModules();
    const { default: freshRouter } = await import("./auth");
    const { pool: freshPool } = await import("../db/index");
    const usual = authRouter;
    authRouter = freshRouter;
    try {
      const email = "carol@example.com";
      const browser = newBrowser();
      await browser.request("/api/auth/sign-up/email", {
        email,
        password: "a-long-enough-test-password",
        name: "Carol",
      });
      expect(await browser.sessionUser()).toMatchObject({ email });
      expect((await browser.startSso()).status).toBe(404);

      // No restart needed once it is back
      provider.offline = false;
      expect(await newBrowser().signInWithSso(ALICE)).toBe("/mcp-servers");
    } finally {
      authRouter = usual;
      await freshPool.end();
    }
  });

  describe("with a password", () => {
    const credentials = {
      email: "bob@example.com",
      password: "a-long-enough-test-password",
    };
    const signUp = () =>
      newBrowser().request("/api/auth/sign-up/email", {
        ...credentials,
        name: "Bob",
      });

    const signsIn = async (email: string, password: string) => {
      const browser = newBrowser();
      await browser.request("/api/auth/sign-in/email", { email, password });
      return (await browser.sessionUser())?.email === email;
    };

    it("signs up, then in", async () => {
      expect((await signUp()).status).toBe(200);
      const browser = newBrowser();
      const response = await browser.request(
        "/api/auth/sign-in/email",
        credentials,
      );
      expect(response.status).toBe(200);
      expect(await browser.sessionUser()).toMatchObject({
        email: credentials.email,
      });
    });

    it("never takes the role or the verified flag from the form", async () => {
      await newBrowser().request("/api/auth/sign-up/email", {
        ...credentials,
        name: "Bob",
        role: "admin",
        emailVerified: true,
      });
      const users = await db
        .select()
        .from(schema.usersTable)
        .where(eq(schema.usersTable.email, credentials.email));
      for (const user of users) {
        expect(user).toMatchObject({ role: "viewer", emailVerified: false });
      }
    });

    it("refuses new accounts once sign-up is disabled", async () => {
      await configService.setSignupDisabled(true);
      expect((await signUp()).status).toBeGreaterThanOrEqual(400);
      expect(await accountsOf(credentials.email)).toHaveLength(0);
    });

    describe("given by someone else", () => {
      const rootPrincipal = async () => {
        const principal = await accessService.getPrincipal("root");
        if (!principal) throw new Error("no administrator");
        return principal;
      };

      it("an administrator, even with sign-up disabled", async () => {
        await configService.setSignupDisabled(true);
        const admin = await rootPrincipal();
        const { success } = await adminImplementations.users.create(
          { ...credentials, name: "Bob", baseRole: "viewer", groupUuids: [] },
          admin,
        );
        expect(success).toBe(true);
        expect(await signsIn(credentials.email, credentials.password)).toBe(
          true,
        );
      });

      it("an administrator, to someone who only had SSO", async () => {
        await existingUser({
          id: "alice",
          email: ALICE.email,
          accounts: [{ providerId: "oidc", accountId: ALICE.sub }],
        });
        const admin = await rootPrincipal();
        for (const password of [
          "first-test-password",
          "second-test-password",
        ]) {
          await adminImplementations.users.setPassword(
            { id: "alice", password },
            admin,
          );
          expect(await signsIn(ALICE.email, password)).toBe(true);
        }
        expect(await signsIn(ALICE.email, "first-test-password")).toBe(false);
        expect(await newBrowser().signInWithSso(ALICE)).toBe("/mcp-servers");
      });

      it("the bootstrap, even with sign-up disabled", async () => {
        await configService.setSignupDisabled(true);
        vi.stubEnv("BOOTSTRAP_USERS", JSON.stringify([credentials]));
        try {
          await initializeEnvironmentConfiguration();
        } finally {
          vi.unstubAllEnvs();
        }
        expect(await signsIn(credentials.email, credentials.password)).toBe(
          true,
        );
      });
    });

    describe("forgotten", () => {
      const forgot = async (email: string) => {
        const response = await newBrowser().request(
          "/api/auth/request-password-reset",
          { email, redirectTo: "/fr/reset-password" },
        );
        return { status: response.status, body: await response.json() };
      };
      const reset = async (token: string, newPassword: string) =>
        (
          await newBrowser().request("/api/auth/reset-password", {
            token,
            newPassword,
          })
        ).status;
      const nextMail = () =>
        vi.waitFor(() => {
          const [mail] = smtp.mails;
          if (!mail) throw new Error("no mail yet");
          return mail;
        });

      it("is replaced with a link that works once, and signs out everywhere", async () => {
        const browser = newBrowser();
        await browser.request("/api/auth/sign-up/email", {
          ...credentials,
          name: "Bob",
        });
        expect(await browser.sessionUser()).not.toBeNull();

        expect((await forgot(credentials.email)).status).toBe(200);
        const mail = await nextMail();
        expect(mail.to).toBe(credentials.email);
        expect(mail.body).toContain("Choisissez un nouveau mot de passe");
        const [, token = ""] =
          mail.body.match(
            /http:\/\/localhost:12008\/fr\/reset-password#token=(\S+)/,
          ) ?? [];

        expect(await reset(token, "short")).toBe(400);
        expect(await reset(token, "another-test-password")).toBe(200);
        expect(await reset(token, "third-test-password")).toBe(400);
        expect(await browser.sessionUser()).toBeNull();
        expect(await signsIn(credentials.email, credentials.password)).toBe(
          false,
        );
        expect(await signsIn(credentials.email, "another-test-password")).toBe(
          true,
        );
      });

      it("does not tell whether an account exists", async () => {
        await signUp();
        expect(await forgot(credentials.email)).toEqual(
          await forgot("nobody@example.com"),
        );
        // Sent in the background: only one of them
        await nextMail();
      });

      it("does not give a password to someone who only has SSO", async () => {
        await existingUser({
          id: "alice",
          email: ALICE.email,
          accounts: [{ providerId: "oidc", accountId: ALICE.sub }],
        });
        await forgot(ALICE.email);
        const { body } = await nextMail();
        expect(body).toContain("/fr/login");
        expect(body).not.toContain("token");
      });

      it("is not replaced for a disabled account", async () => {
        await existingUser({
          id: "alice",
          email: ALICE.email,
          disabled: true,
          accounts: [{ providerId: "credential", accountId: "alice" }],
        });
        await forgot(ALICE.email);
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(smtp.mails).toEqual([]);
      });
    });

    describe("with two-factor authentication", () => {
      const post = async (
        browser: ReturnType<typeof newBrowser>,
        path: string,
        body: object,
      ) => {
        const response = await browser.request(`/api/auth${path}`, body);
        return {
          status: response.status,
          body: (await response.json()) as Record<string, unknown>,
        };
      };
      const signIn = (browser: ReturnType<typeof newBrowser>) =>
        post(browser, "/sign-in/email", credentials);

      /** Bob, with a second factor set up in the browser returned */
      async function setUp() {
        await signUp();
        const browser = newBrowser();
        await signIn(browser);
        const { id } = present(await browser.sessionUser());
        const { body } = await post(browser, "/two-factor/enable", {
          password: credentials.password,
        });
        const uri = String(body.totpURI);
        await post(browser, "/two-factor/verify-totp", { code: codeFor(uri) });
        return { browser, id, uri, codes: body.backupCodes as string[] };
      }
      const activityOf = async (userId: string) =>
        (
          await db
            .select()
            .from(schema.activityLogsTable)
            .where(eq(schema.activityLogsTable.target_id, userId))
            .orderBy(schema.activityLogsTable.created_at)
        ).map(({ action, details }) =>
          details.secondFactor
            ? `${action} ${String(details.secondFactor)}`
            : action,
        );
      const callerOf = async (browser: ReturnType<typeof newBrowser>) => {
        const response = await browser.request("/api/auth/get-session");
        const { user, session } = (await response.json()) as {
          user: { id: string };
          session: { id: string };
        };
        return {
          principal: present(await accessService.getPrincipal(user.id)),
          sessionId: session.id,
        };
      };

      it("is not on until a first code is given", async () => {
        await signUp();
        const browser = newBrowser();
        await signIn(browser);
        expect(
          (await post(browser, "/two-factor/enable", { password: "wrong" }))
            .status,
        ).toBe(400);
        await post(browser, "/two-factor/enable", {
          password: credentials.password,
        });
        // Whoever left the setup halfway still signs in
        expect(await signsIn(credentials.email, credentials.password)).toBe(
          true,
        );
      });

      it("asks for a code after the password", async () => {
        const { id, uri } = await setUp();
        const browser = newBrowser();

        const { body } = await signIn(browser);
        expect(body).toMatchObject({
          twoFactorRedirect: true,
          twoFactorMethods: ["totp"],
        });
        expect(await browser.sessionUser()).toBeNull();

        const wrong = await post(browser, "/two-factor/verify-totp", {
          code: "000000",
        });
        expect(wrong.status).toBe(401);
        expect(await browser.sessionUser()).toBeNull();

        await post(browser, "/two-factor/verify-totp", { code: codeFor(uri) });
        expect(await browser.sessionUser()).toMatchObject({ id });
        expect(await activityOf(id)).toEqual([
          "user.created",
          // Signing up, then in
          "auth.sign_in",
          "auth.sign_in",
          "user.two_factor_enabled",
          "auth.sign_in app",
        ]);
      });

      it("accepts each backup code once", async () => {
        const { browser: first, codes } = await setUp();
        const useCode = async () => {
          const browser = newBrowser();
          await signIn(browser);
          await post(browser, "/two-factor/verify-backup-code", {
            code: codes[0],
          });
          return browser.sessionUser();
        };
        expect(await useCode()).not.toBeNull();
        expect(await useCode()).toBeNull();
        expect(
          await accountImplementations.get(await callerOf(first)),
        ).toMatchObject({
          twoFactorEnabled: true,
          backupCodesLeft: codes.length - 1,
        });
      });

      it("trusts a device until someone signs out everywhere else", async () => {
        const { browser: first, id, uri } = await setUp();
        const phone = newBrowser();
        await signIn(phone);
        await post(phone, "/two-factor/verify-totp", {
          code: codeFor(uri),
          trustDevice: true,
        });
        expect((await signIn(phone)).body.twoFactorRedirect).toBeUndefined();
        expect((await activityOf(id)).at(-1)).toBe(
          "auth.sign_in trusted_device",
        );

        await accountImplementations.revokeOthers(await callerOf(first));
        expect(await first.sessionUser()).not.toBeNull();
        expect(await phone.sessionUser()).toBeNull();
        expect((await signIn(phone)).body.twoFactorRedirect).toBe(true);
      });

      it("is removed by an administrator for someone who lost everything", async () => {
        const { id } = await setUp();
        const root = present(await accessService.getPrincipal("root"));
        await adminImplementations.users.resetTwoFactor({ id }, root);
        expect(await signsIn(credentials.email, credentials.password)).toBe(
          true,
        );
        expect(await activityOf(id)).toContain("user.two_factor_reset");
      });

      it("is turned off with the password", async () => {
        const { browser, id } = await setUp();
        await post(browser, "/two-factor/disable", {
          password: credentials.password,
        });
        expect(await signsIn(credentials.email, credentials.password)).toBe(
          true,
        );
        expect(await activityOf(id)).toContain("user.two_factor_disabled");
      });

      it("leaves SSO to the identity provider", async () => {
        const { id } = await setUp();
        await db
          .update(schema.usersTable)
          .set({ emailVerified: true })
          .where(eq(schema.usersTable.id, id));
        const browser = newBrowser();
        await browser.signInWithSso({ ...ALICE, email: credentials.email });
        expect(await browser.sessionUser()).toMatchObject({ id });
      });

      it("shows and ends the sessions of their owner only", async () => {
        const { browser } = await setUp();
        const caller = await callerOf(browser);
        const { sessions } = await accountImplementations.get(caller);
        // The one made by signing up is still open
        const others = sessions.filter((session) => !session.current);
        expect(others).toHaveLength(sessions.length - 1);

        const root = present(await accessService.getPrincipal("root"));
        await accountImplementations.revokeSession(
          { id: others[0].id },
          { principal: root, sessionId: "none" },
        );
        expect((await accountImplementations.get(caller)).sessions).toEqual(
          sessions,
        );
        await accountImplementations.revokeSession(
          { id: others[0].id },
          caller,
        );
        expect(
          (await accountImplementations.get(caller)).sessions,
        ).toHaveLength(sessions.length - 1);
        await expect(
          accountImplementations.revokeSession(
            { id: caller.sessionId },
            caller,
          ),
        ).rejects.toThrow("Sign out");
      });
    });

    it("records a changed password", async () => {
      await signUp();
      const browser = newBrowser();
      await browser.request("/api/auth/sign-in/email", credentials);
      const { id } = present(await browser.sessionUser());
      const change = async (currentPassword: string) =>
        (
          await browser.request("/api/auth/change-password", {
            currentPassword,
            newPassword: "another-test-password",
          })
        ).status;
      expect(await change("wrong-password")).toBe(400);
      expect(await change(credentials.password)).toBe(200);
      expect(await signsIn(credentials.email, "another-test-password")).toBe(
        true,
      );
      const changes = await db
        .select()
        .from(schema.activityLogsTable)
        .where(eq(schema.activityLogsTable.target_id, id));
      expect(
        changes.filter(({ action }) => action === "user.password_changed"),
      ).toHaveLength(1);
    });

    it("refuses everything when only SSO is allowed", async () => {
      await signUp();
      await configService.setBasicAuthDisabled(true);
      const response = await newBrowser().request(
        "/api/auth/sign-in/email",
        credentials,
      );
      expect(response.status).toBe(403);
    });
  });
});
