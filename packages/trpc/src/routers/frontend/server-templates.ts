import {
  type AccessPrincipal,
  type AttachServersRequest,
  AttachServersRequestSchema,
  type CreateServerTemplateRequest,
  CreateServerTemplateRequestSchema,
  type DraftServerTemplateRequest,
  DraftServerTemplateRequestSchema,
  type DraftServerTemplateResponse,
  DraftServerTemplateResponseSchema,
  type SaveServerTemplateResponse,
  SaveServerTemplateResponseSchema,
  type ServerTemplate,
  type ServerTemplateActionResponse,
  ServerTemplateActionResponseSchema,
  ServerTemplateSchema,
  type UpdateServerTemplateRequest,
  UpdateServerTemplateRequestSchema,
} from "@repo/zod-types";
import { z } from "zod";

import { protectedProcedure, router } from "../../trpc";

const UuidRequestSchema = z.object({ uuid: z.string().uuid() });

/** Templates: what several MCP servers have in common, written once. */
export const createServerTemplatesRouter = (implementations: {
  list: (principal: AccessPrincipal) => Promise<ServerTemplate[]>;
  draft: (
    input: DraftServerTemplateRequest,
    principal: AccessPrincipal,
  ) => Promise<DraftServerTemplateResponse>;
  create: (
    input: CreateServerTemplateRequest,
    principal: AccessPrincipal,
  ) => Promise<SaveServerTemplateResponse>;
  update: (
    input: UpdateServerTemplateRequest,
    principal: AccessPrincipal,
  ) => Promise<SaveServerTemplateResponse>;
  attach: (
    input: AttachServersRequest,
    principal: AccessPrincipal,
  ) => Promise<SaveServerTemplateResponse>;
  detach: (
    input: { uuid: string },
    principal: AccessPrincipal,
  ) => Promise<ServerTemplateActionResponse>;
  delete: (
    input: { uuid: string },
    principal: AccessPrincipal,
  ) => Promise<ServerTemplateActionResponse>;
}) =>
  router({
    list: protectedProcedure
      .output(z.array(ServerTemplateSchema))
      .query(({ ctx }) => implementations.list(ctx.principal)),

    /** What existing servers have in common, as a template to review. */
    draft: protectedProcedure
      .input(DraftServerTemplateRequestSchema)
      .output(DraftServerTemplateResponseSchema)
      .mutation(({ input, ctx }) =>
        implementations.draft(input, ctx.principal),
      ),

    create: protectedProcedure
      .input(CreateServerTemplateRequestSchema)
      .output(SaveServerTemplateResponseSchema)
      .mutation(({ input, ctx }) =>
        implementations.create(input, ctx.principal),
      ),

    update: protectedProcedure
      .input(UpdateServerTemplateRequestSchema)
      .output(SaveServerTemplateResponseSchema)
      .mutation(({ input, ctx }) =>
        implementations.update(input, ctx.principal),
      ),

    attach: protectedProcedure
      .input(AttachServersRequestSchema)
      .output(SaveServerTemplateResponseSchema)
      .mutation(({ input, ctx }) =>
        implementations.attach(input, ctx.principal),
      ),

    /** `uuid` is that of the server. It keeps its configuration. */
    detach: protectedProcedure
      .input(UuidRequestSchema)
      .output(ServerTemplateActionResponseSchema)
      .mutation(({ input, ctx }) =>
        implementations.detach(input, ctx.principal),
      ),

    delete: protectedProcedure
      .input(UuidRequestSchema)
      .output(ServerTemplateActionResponseSchema)
      .mutation(({ input, ctx }) =>
        implementations.delete(input, ctx.principal),
      ),
  });
