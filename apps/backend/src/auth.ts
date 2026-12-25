import type { ActivityAction } from "@repo/zod-types";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import {
  genericOAuth,
  GenericOAuthConfig,
  twoFactor,
} from "better-auth/plugins";

import { db } from "./db/index";
import { forgetTrustedDevices } from "./db/repositories/account.repo";
import { usersRepository } from "./db/repositories/users.repo";
import * as schema from "./db/schema";
import { accessService } from "./lib/access/access.service";
import { accessSettings } from "./lib/access/access-settings";
import { getAuthRequestStore } from "./lib/access/auth-request-context";
import { extractGroupsFromClaims } from "./lib/access/oidc-groups";
import { oidcSyncService } from "./lib/access/oidc-sync.service";
import { ssoAccountId, ssoCallbackUrl } from "./lib/access/sso-compat";
import { activityLog } from "./lib/activity/activity-log.service";
import { configService } from "./lib/config.service";
import { isMailConfigured, sendMail } from "./lib/mail/mailer";
import {
  languageOf,
  passwordResetMail,
  RESET_LINK_MINUTES,
} from "./lib/mail/password-reset";
import logger from "./utils/logger";

// Provide default values for development
if (!process.env.BETTER_AUTH_SECRET) {
  throw new Error("BETTER_AUTH_SECRET environment variable is required");
}
if (!process.env.APP_URL) {
  throw new Error("APP_URL environment variable is required");
}

const BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET;
const BETTER_AUTH_URL = process.env.APP_URL;

// Email/password endpoints, refused while basic authentication is disabled
// (SSO only). Trusted internal calls (bootstrap) are not affected.
const PASSWORD_AUTH_PATHS = new Set([
  "/sign-in/email",
  "/sign-up/email",
  "/forgot-password",
  "/request-password-reset",
  "/reset-password",
]);

// Endpoints that also accept an ID token in place of the SSO round trip
const ID_TOKEN_PATHS = new Set(["/sign-in/social", "/link-social"]);

// OIDC Provider configuration - optional, only if environment variables are provided
const oidcProviders: GenericOAuthConfig[] = [];

// Add OIDC provider if configured
if (process.env.OIDC_CLIENT_ID && process.env.OIDC_CLIENT_SECRET) {
  const providerId = process.env.OIDC_PROVIDER_ID || "oidc";
  const oidcConfig: GenericOAuthConfig = {
    providerId,
    // Existing deployments registered this address at their provider
    redirectURI: ssoCallbackUrl(BETTER_AUTH_URL, providerId),
    // Existing accounts are stored under this identifier
    accountSubject: ({ profile }) => ssoAccountId(profile),
    clientId: process.env.OIDC_CLIENT_ID,
    clientSecret: process.env.OIDC_CLIENT_SECRET,
    scopes: (process.env.OIDC_SCOPES || "openid email profile").split(" "),
    pkce: process.env.OIDC_PKCE !== "false", // Enable PKCE by default for security
    discoveryUrl: process.env.OIDC_DISCOVERY_URL,
    // Optional: replaces the authorization endpoint found by discovery
    authorizationUrl: process.env.OIDC_AUTHORIZATION_URL,
    // Called on every OIDC callback (sign-up and sign-in) with all ID token /
    // userinfo claims. Capture the groups claim for the database hooks below,
    // which apply role/group mappings once the user and session exist.
    mapProfileToUser: async (profile) => {
      const store = getAuthRequestStore();
      if (store) {
        const claimName = await accessSettings.getOidcGroupsClaim();
        store.oidc = {
          groups: extractGroupsFromClaims(
            profile as Record<string, unknown>,
            claimName,
          ),
          email: typeof profile.email === "string" ? profile.email : null,
          // Many providers leave the claim out; "false" (some send it as
          // text) means the user typed any address they wanted
          emailUnverified: ["false", false].includes(
            profile.email_verified as string | boolean,
          ),
        };
      }
      return {};
    },
  };

  oidcProviders.push(oidcConfig);
  logger.info(`✓ OIDC Provider configured: ${oidcConfig.providerId}`);
}

// Default trusted origins for development
const DEFAULT_TRUSTED_ORIGINS = [
  "http://localhost",
  "http://localhost:3000",
  "http://localhost:12008",
  "http://127.0.0.1",
  "http://127.0.0.1:12008",
  "http://127.0.0.1:3000",
  "http://0.0.0.0",
  "http://0.0.0.0:3000",
  "http://0.0.0.0:12008",
];

// Parse extra trusted origins from environment variable (comma-separated)
const extraTrustedOrigins = process.env.EXTRA_TRUSTED_ORIGINS
  ? process.env.EXTRA_TRUSTED_ORIGINS.split(",")
      .map((origin: string) => origin.trim())
      .filter(Boolean)
  : [];

const trustedOrigins = [...DEFAULT_TRUSTED_ORIGINS, ...extraTrustedOrigins];

async function sendPasswordReset(
  user: { id: string; email: string },
  url: string,
  token: string,
): Promise<void> {
  if ((await usersRepository.findById(user.id))?.disabled) return;
  const methods = await usersRepository.getAuthMethods([user.id]);
  await sendMail(
    passwordResetMail({
      to: user.email,
      appUrl: BETTER_AUTH_URL,
      language: languageOf(new URL(url).searchParams.get("callbackURL")),
      // A mail must not add a password to an account that only uses SSO
      token: methods.get(user.id)?.includes("credential") ? token : undefined,
    }),
  );
}

/** The name authenticator apps show: someone may use several MetaMCP. */
const TWO_FACTOR_ISSUER = `MetaMCP (${new URL(BETTER_AUTH_URL).hostname})`;

const recordSignIn = (
  user: { id: string; email: string },
  method: "sso" | "password",
  secondFactor?: string,
) =>
  activityLog.record({
    actor: { kind: "user", userId: user.id },
    action: "auth.sign_in",
    target: { type: "user", id: user.id, label: user.email },
    details: { method, ...(secondFactor && { secondFactor }) },
  });

/** Codes that finish signing in, and what they are called in the logs. */
const SECOND_FACTORS: Record<string, string> = {
  "/two-factor/verify-totp": "app",
  "/two-factor/verify-backup-code": "backup_code",
};

/**
 * With two-factor authentication, the right password alone also opens a
 * session, which the plugin ends to ask for a code. On a trusted device it
 * stays: this one comes after that plugin, and sees whether it did.
 */
const trustedDeviceSignIns = {
  id: "trusted-device-sign-ins",
  hooks: {
    after: [
      {
        matcher: (context: { path?: string }) =>
          context.path === "/sign-in/email",
        handler: createAuthMiddleware(async (ctx) => {
          const signedIn = ctx.context.newSession?.user;
          if (signedIn?.twoFactorEnabled) {
            await recordSignIn(signedIn, "password", "trusted_device");
          }
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;

export const auth = betterAuth({
  secret: BETTER_AUTH_SECRET,
  baseURL: BETTER_AUTH_URL,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.usersTable,
      session: schema.sessionsTable,
      account: schema.accountsTable,
      verification: schema.verificationsTable,
      twoFactor: schema.twoFactorsTable,
    },
  }),
  trustedOrigins,
  plugins: [
    // Add generic OAuth plugin for OIDC support
    ...(oidcProviders.length > 0
      ? [genericOAuth({ config: oidcProviders })]
      : []),
    // For passwords only: the identity provider is in charge of its own
    twoFactor({ issuer: TWO_FACTOR_ISSUER }),
    trustedDeviceSignIns,
  ],
  emailAndPassword: {
    enabled: true, // This will be dynamically controlled by middleware
    requireEmailVerification: false, // Set to true if you want email verification
    resetPasswordTokenExpiresIn: RESET_LINK_MINUTES * 60,
    revokeSessionsOnPasswordReset: true,
    // Without a mail server, administrators set passwords
    sendResetPassword: isMailConfigured()
      ? async ({ user, url, token }) => {
          // Not awaited: the time taken would tell whether the account exists
          void sendPasswordReset(user, url, token).catch((error) =>
            logger.error(`Password reset mail to user ${user.id}:`, error),
          );
        }
      : undefined,
    onPasswordReset: async ({ user }) => {
      logger.info(`User ${user.id} chose a new password from a mail`);
      await activityLog.record({
        actor: { kind: "user", userId: user.id },
        action: "user.password_reset",
        target: { type: "user", id: user.id, label: user.email },
        details: { via: "mail" },
      });
    },
  },
  account: {
    // Tokens returned by the identity provider are stored encrypted.
    encryptOAuthTokens: true,
    accountLinking: {
      enabled: true,
      // Allow linking accounts with the same email address
      allowDifferentEmails: false,
      // Trusted providers for automatic linking (add your OIDC provider here)
      trustedProviders: oidcProviders.map((p) => p.providerId),
      // Allow automatic linking for same email addresses
      allowSameEmail: true,
      // Require email verification for account linking
      requireEmailVerification: false,
    },
  },
  session: {
    // Session lifetimes are env-var configurable so deployers can tune
    // how often users re-touch the gateway via SSO without rebuilding
    // the image. Defaults match the previous hardcoded values exactly,
    // so this is a strict superset — no behavior change for existing
    // installs that don't set the env vars.
    expiresIn: (() => {
      const raw = process.env.BETTER_AUTH_SESSION_EXPIRES_IN_SECONDS;
      const parsed = raw ? Number.parseInt(raw, 10) : NaN;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 60 * 60 * 24 * 7; // 7 days (default)
    })(),
    updateAge: (() => {
      const raw = process.env.BETTER_AUTH_SESSION_UPDATE_AGE_SECONDS;
      const parsed = raw ? Number.parseInt(raw, 10) : NaN;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 60 * 60 * 24; // 1 day (default — how often the session expiry is bumped on access)
    })(),
  },
  user: {
    additionalFields: {
      // Never user input: better-auth only links an SSO identity to an
      // existing local account whose email is verified, so a writable flag
      // let anyone pre-register a victim's email and capture their SSO login.
      emailVerified: {
        type: "boolean",
        defaultValue: false,
        input: false,
      },
      // RBAC base role. Never accepted from sign-up input: it is computed in
      // databaseHooks.user.create.before and managed by administrators.
      role: {
        type: "string",
        defaultValue: "viewer",
        input: false,
      },
    },
  },
  rateLimit: {
    customRules: {
      // Asked for at every page, and for every link a page prefetches: people
      // sharing an address would look signed out. There is nothing to guess.
      "/get-session": false,
    },
  },
  advanced: {
    crossSubDomainCookies: {
      enabled: true,
    },
  },
  // Follows LOG_LEVEL ('all' | 'info' | 'errors-only' | 'none')
  logger: {
    disabled: process.env.LOG_LEVEL === "none",
    level:
      process.env.LOG_LEVEL === "all"
        ? "debug"
        : process.env.LOG_LEVEL === "info"
          ? "info"
          : "error",
  },
  // Failed OAuth/OIDC callbacks land on the login page (?error=<code>).
  onAPIError: {
    errorURL: `${BETTER_AUTH_URL}/login`,
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user, context) => {
          const store = getAuthRequestStore();
          const isOidcLogin = Boolean(store?.oidc);
          const refuse = async (reason: string) =>
            activityLog.record({
              actor: { kind: "system", label: "Sign-in" },
              action: "auth.sign_in_denied",
              outcome: "denied",
              target: { type: "user", id: null, label: user.email ?? null },
              details: { reason, method: isOidcLogin ? "sso" : "password" },
            });

          if (!store?.bypassSignupRestrictions) {
            // Check if signup is disabled based on the registration method
            const isSignupDisabled = await configService.isSignupDisabled();
            const isSsoSignupDisabled =
              await configService.isSsoSignupDisabled();

            // Determine if this is an SSO/OAuth registration by checking the request path
            // OAuth/SSO registrations typically come through callback endpoints
            const isSsoRegistration =
              isOidcLogin ||
              context?.path?.includes("/callback/") ||
              context?.path?.includes("/oauth/") ||
              context?.path?.includes("/oidc/");

            if (isSsoRegistration) {
              if (isSsoSignupDisabled) {
                await refuse("sso_signup_disabled");
                // The code is what the login page receives (?error=<code>)
                throw new APIError("FORBIDDEN", {
                  code: "sso_signup_disabled",
                  message: "Sign-up through SSO is currently disabled.",
                });
              }
            } else {
              if (isSignupDisabled) {
                await refuse("signup_disabled");
                throw new Error("New user registration is currently disabled.");
              }
            }
          }

          if (
            store?.oidc &&
            !(await oidcSyncService.isLoginAllowed(store.oidc.groups))
          ) {
            await refuse("sso_no_matching_group");
            throw new APIError("FORBIDDEN", {
              code: "sso_no_matching_group",
              message:
                "Your identity provider groups do not grant access to MetaMCP.",
            });
          }

          // Initial base role: the very first account and ADMIN_EMAILS are
          // administrators, everyone else gets the configured default role.
          // ADMIN_EMAILS only counts when the address is vouched for (SSO,
          // bootstrap / administrator, verified): anyone can self-register
          // with an address listed there but not registered yet.
          const email = String(user.email ?? "").toLowerCase();
          const isFirstUser = (await usersRepository.count()) === 0;
          const emailIsTrusted =
            (isOidcLogin && !store?.oidc?.emailUnverified) ||
            Boolean(store?.bypassSignupRestrictions) ||
            user.emailVerified === true;
          const role =
            isFirstUser ||
            (emailIsTrusted && accessSettings.getAdminEmails().includes(email))
              ? "admin"
              : await accessSettings.getDefaultRole();

          return { data: { ...user, role } };
        },
        after: async (user) => {
          const store = getAuthRequestStore();
          // Accounts created by administrators or the bootstrap are
          // recorded by the code that creates them.
          if (store?.bypassSignupRestrictions) return;
          const created = await usersRepository.findById(user.id);
          await activityLog.record(
            store?.oidc
              ? {
                  actor: { kind: "system", label: "SSO provisioning" },
                  action: "user.provisioned",
                  target: { type: "user", id: user.id, label: user.email },
                  details: { baseRole: created?.role ?? null },
                }
              : {
                  actor: { kind: "user", userId: user.id },
                  action: "user.created",
                  target: { type: "user", id: user.id, label: user.email },
                  details: { via: "sign-up", baseRole: created?.role ?? null },
                },
          );
        },
      },
    },
    session: {
      create: {
        before: async (session, context) => {
          const store = getAuthRequestStore();
          const user = await usersRepository.findById(session.userId);

          const deny = async (
            code: string,
            message: string,
          ): Promise<never> => {
            await activityLog.record({
              actor: { kind: "user", userId: session.userId },
              action: "auth.sign_in_denied",
              outcome: "denied",
              target: {
                type: "user",
                id: session.userId,
                label: user?.email ?? null,
              },
              details: {
                reason: code,
                method: store?.oidc ? "sso" : "password",
              },
            });
            // OIDC callbacks are browser navigations: redirect to the login
            // page instead of returning a JSON error.
            if (store?.oidc && context && "redirect" in context) {
              throw context.redirect(`${BETTER_AUTH_URL}/login?error=${code}`);
            }
            throw new APIError("FORBIDDEN", { message });
          };

          if (user?.disabled) {
            await deny(
              "account_disabled",
              "Your account has been disabled. Contact an administrator.",
            );
          }
          if (
            store?.oidc &&
            !(await oidcSyncService.isLoginAllowed(store.oidc.groups))
          ) {
            await deny(
              "sso_no_matching_group",
              "Your identity provider groups do not grant access to MetaMCP.",
            );
          }
          return { data: session };
        },
        after: async (session, context) => {
          const store = getAuthRequestStore();
          try {
            const user = await usersRepository.findById(session.userId);
            const path = context?.path ?? "";
            // Turning two-factor authentication on or off renews the session
            const isRenewed =
              path.startsWith("/two-factor/") && context?.context.session;
            const awaitsSecondFactor =
              path === "/sign-in/email" && user?.twoFactorEnabled;
            if (
              user &&
              !store?.bypassSignupRestrictions &&
              !isRenewed &&
              !awaitsSecondFactor
            ) {
              await recordSignIn(
                user,
                store?.oidc ? "sso" : "password",
                SECOND_FACTORS[path],
              );
            }
            if (
              user &&
              user.role !== "admin" &&
              (user.emailVerified ||
                (store?.oidc && !store.oidc.emailUnverified)) &&
              accessSettings.getAdminEmails().includes(user.email.toLowerCase())
            ) {
              await usersRepository.setRole(user.id, "admin");
              await activityLog.record({
                actor: { kind: "system", label: "ADMIN_EMAILS" },
                action: "user.promoted",
                target: { type: "user", id: user.id, label: user.email },
                details: {
                  changes: { baseRole: { from: user.role, to: "admin" } },
                },
              });
            }
            if (store?.oidc && user) {
              await oidcSyncService.syncUser(user.id, store.oidc.groups);
            }
          } catch (error) {
            // Never block a login because of a sync failure.
            logger.error("Post-login RBAC sync failed:", error);
          } finally {
            accessService.invalidateUser(session.userId);
          }
        },
      },
    },
  },
  hooks: {
    // "Disable basic authentication" (SSO only) must hold on the API, not
    // only in the login form. (A top-level `middleware` option used for this
    // is not a better-auth option and was silently ignored.)
    before: createAuthMiddleware(async (ctx) => {
      if (
        PASSWORD_AUTH_PATHS.has(ctx.path) &&
        !getAuthRequestStore()?.bypassSignupRestrictions &&
        (await configService.isBasicAuthDisabled())
      ) {
        throw new APIError("FORBIDDEN", {
          message:
            "Basic email/password authentication is currently disabled. Please use SSO/OIDC authentication instead.",
        });
      }
      // MetaMCP only signs people in through the browser round trip, which
      // binds the ID token to a nonce of its own. Refuse tokens handed over
      // directly: one found in a log or another application could be replayed.
      if (ID_TOKEN_PATHS.has(ctx.path) && ctx.body?.idToken) {
        throw new APIError("FORBIDDEN", {
          message: "Signing in with an ID token is not supported.",
        });
      }
    }),
    // What people change about how they sign in
    after: createAuthMiddleware(async (ctx) => {
      const user = ctx.context.session?.user;
      if (!user || isAPIError(ctx.context.returned)) return;
      const record = (action: ActivityAction) =>
        activityLog.record({
          actor: { kind: "user", userId: user.id },
          action,
          target: { type: "user", id: user.id, label: user.email },
        });
      if (ctx.path === "/change-password") {
        await record("user.password_changed");
      } else if (
        ctx.path === "/two-factor/verify-totp" &&
        !user.twoFactorEnabled
      ) {
        await record("user.two_factor_enabled");
      } else if (ctx.path === "/two-factor/disable") {
        // Another device must not skip the code of the next setup
        await forgetTrustedDevices(db, user.id);
        await record("user.two_factor_disabled");
      }
    }),
  },
});

console.log("✓ Better Auth instance created successfully");
console.log(`✓ OIDC Providers configured: ${oidcProviders.length}`);

export type Session = typeof auth.$Infer.Session.session;
// Note: User type needs to be inferred from Session.user
export type User = typeof auth.$Infer.Session.user;
