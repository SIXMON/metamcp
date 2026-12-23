import {
  type AccessPrincipal,
  GetToolUsageRequestSchema,
  GetToolUsageResponseSchema,
  ListMcpRequestAuditLogsRequestSchema,
  ListMcpRequestAuditLogsResponseSchema,
} from "@repo/zod-types";
import { z } from "zod";

import { protectedProcedure, router } from "../../trpc";

export const createMcpRequestAuditLogsRouter = (implementations: {
  list: (
    input: z.infer<typeof ListMcpRequestAuditLogsRequestSchema>,
    principal: AccessPrincipal,
  ) => Promise<z.infer<typeof ListMcpRequestAuditLogsResponseSchema>>;
  usage: (
    input: z.infer<typeof GetToolUsageRequestSchema>,
    principal: AccessPrincipal,
  ) => Promise<z.infer<typeof GetToolUsageResponseSchema>>;
}) => {
  return router({
    list: protectedProcedure
      .input(ListMcpRequestAuditLogsRequestSchema)
      .output(ListMcpRequestAuditLogsResponseSchema)
      .query(async ({ input, ctx }) => {
        return implementations.list(input, ctx.principal);
      }),

    usage: protectedProcedure
      .input(GetToolUsageRequestSchema)
      .output(GetToolUsageResponseSchema)
      .query(async ({ input, ctx }) => {
        return implementations.usage(input, ctx.principal);
      }),
  });
};
