import {
  type AccessPrincipal,
  type CheckUpdatesResponse,
  CheckUpdatesResponseSchema,
  type McpServerVersion,
  type McpServerVersionDetails,
  McpServerVersionDetailsSchema,
  McpServerVersionSchema,
  type McpUpdateResult,
  McpUpdateResultSchema,
  type PackageRelease,
  PackageReleaseSchema,
  ServerVersionRequestSchema,
  type ServerVersionTarget,
  ServerVersionTargetSchema,
  type SetUpdatePolicyRequest,
  SetUpdatePolicyRequestSchema,
  type UpdateServerVersionRequest,
  UpdateServerVersionRequestSchema,
  type UpdateSettings,
  UpdateSettingsSchema,
} from "@repo/zod-types";
import { z } from "zod";

import { adminProcedure, protectedProcedure, router } from "../../trpc";

/** Versions of MCP servers: what runs, what is out, updates and policies. */
export const createMcpUpdatesRouter = (implementations: {
  list: (principal: AccessPrincipal) => Promise<McpServerVersion[]>;
  get: (
    input: { uuid: string },
    principal: AccessPrincipal,
  ) => Promise<McpServerVersionDetails>;
  releases: (
    input: { uuid: string },
    principal: AccessPrincipal,
  ) => Promise<PackageRelease[]>;
  check: (
    input: { uuid?: string },
    principal: AccessPrincipal,
  ) => Promise<CheckUpdatesResponse>;
  startTrial: (
    input: ServerVersionTarget,
    principal: AccessPrincipal,
  ) => Promise<McpUpdateResult>;
  startUpdate: (
    input: UpdateServerVersionRequest,
    principal: AccessPrincipal,
  ) => Promise<McpUpdateResult>;
  setPolicy: (
    input: SetUpdatePolicyRequest,
    principal: AccessPrincipal,
  ) => Promise<McpUpdateResult>;
  getSettings: () => Promise<UpdateSettings>;
  setSettings: (
    input: UpdateSettings,
    principal: AccessPrincipal,
  ) => Promise<McpUpdateResult>;
}) => {
  return router({
    list: protectedProcedure
      .output(z.array(McpServerVersionSchema))
      .query(async ({ ctx }) => await implementations.list(ctx.principal)),

    get: protectedProcedure
      .input(ServerVersionRequestSchema)
      .output(McpServerVersionDetailsSchema)
      .query(
        async ({ input, ctx }) =>
          await implementations.get(input, ctx.principal),
      ),

    releases: protectedProcedure
      .input(ServerVersionRequestSchema)
      .output(z.array(PackageReleaseSchema))
      .query(
        async ({ input, ctx }) =>
          await implementations.releases(input, ctx.principal),
      ),

    // One server, or every server the caller can edit
    check: protectedProcedure
      .input(ServerVersionRequestSchema.partial())
      .output(CheckUpdatesResponseSchema)
      .mutation(
        async ({ input, ctx }) =>
          await implementations.check(input, ctx.principal),
      ),

    // Trials and updates run in the background: follow `job` with `get`
    startTrial: protectedProcedure
      .input(ServerVersionTargetSchema)
      .output(McpUpdateResultSchema)
      .mutation(
        async ({ input, ctx }) =>
          await implementations.startTrial(input, ctx.principal),
      ),

    startUpdate: protectedProcedure
      .input(UpdateServerVersionRequestSchema)
      .output(McpUpdateResultSchema)
      .mutation(
        async ({ input, ctx }) =>
          await implementations.startUpdate(input, ctx.principal),
      ),

    setPolicy: protectedProcedure
      .input(SetUpdatePolicyRequestSchema)
      .output(McpUpdateResultSchema)
      .mutation(
        async ({ input, ctx }) =>
          await implementations.setPolicy(input, ctx.principal),
      ),

    getSettings: adminProcedure
      .output(UpdateSettingsSchema)
      .query(async () => await implementations.getSettings()),

    setSettings: adminProcedure
      .input(UpdateSettingsSchema)
      .output(McpUpdateResultSchema)
      .mutation(
        async ({ input, ctx }) =>
          await implementations.setSettings(input, ctx.principal),
      ),
  });
};
