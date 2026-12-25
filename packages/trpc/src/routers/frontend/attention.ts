import {
  type AccessPrincipal,
  type AlertSettings,
  AlertSettingsSchema,
  type GetAttentionResponse,
  GetAttentionResponseSchema,
  type TestAlertResponse,
  TestAlertResponseSchema,
  type UpdateAlertSettingsRequest,
  UpdateAlertSettingsRequestSchema,
} from "@repo/zod-types";

import { protectedProcedure, router } from "../../trpc";

/** What the user has to deal with, and how MetaMCP tells them about it. */
export const createAttentionRouter = (implementations: {
  get: (principal: AccessPrincipal) => Promise<GetAttentionResponse>;
  getAlertSettings: (principal: AccessPrincipal) => Promise<AlertSettings>;
  updateAlertSettings: (
    input: UpdateAlertSettingsRequest,
    principal: AccessPrincipal,
  ) => Promise<AlertSettings>;
  testAlert: (principal: AccessPrincipal) => Promise<TestAlertResponse>;
}) =>
  router({
    get: protectedProcedure
      .output(GetAttentionResponseSchema)
      .query(({ ctx }) => implementations.get(ctx.principal)),

    getAlertSettings: protectedProcedure
      .output(AlertSettingsSchema)
      .query(({ ctx }) => implementations.getAlertSettings(ctx.principal)),

    updateAlertSettings: protectedProcedure
      .input(UpdateAlertSettingsRequestSchema)
      .output(AlertSettingsSchema)
      .mutation(({ input, ctx }) =>
        implementations.updateAlertSettings(input, ctx.principal),
      ),

    testAlert: protectedProcedure
      .output(TestAlertResponseSchema)
      .mutation(({ ctx }) => implementations.testAlert(ctx.principal)),
  });
