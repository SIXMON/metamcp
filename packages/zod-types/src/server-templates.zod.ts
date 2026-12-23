import { z } from "zod";

import { ResourceOwnerSchema } from "./access.zod";
import {
  ForwardHeadersRecordSchema,
  McpServerTypeEnum,
} from "./mcp-servers.zod";
import {
  placeholdersIn,
  TemplateVariableSchema,
} from "./template-variables.zod";

/**
 * Server templates: what several MCP servers have in common, written once.
 * `{{NAME}}` in an argument, an environment variable, the URL, the bearer
 * token or a header is asked for each server.
 */

/** The part of a server's configuration that a template defines. */
export const TemplateConfigSchema = z.object({
  type: McpServerTypeEnum,
  command: z.string().nullable(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  url: z.string().nullable(),
  bearerToken: z.string().nullable(),
  headers: z.record(z.string(), z.string()),
  forward_headers: z.record(z.string(), z.string()),
});
export type TemplateConfig = z.infer<typeof TemplateConfigSchema>;

/** The names of the values a configuration asks for, each once. */
export function templateVariableNames(
  config: Pick<
    TemplateConfig,
    "args" | "env" | "url" | "bearerToken" | "headers"
  >,
): string[] {
  return [
    ...new Set(
      [
        ...config.args,
        ...Object.values(config.env),
        config.url ?? "",
        config.bearerToken ?? "",
        ...Object.values(config.headers),
      ].flatMap(placeholdersIn),
    ),
  ];
}

const SECRET_NAME =
  /TOKEN|KEY|SECRET|PASS|PWD|AUTH|CREDENTIAL|COOKIE|DSN|CONNECTION|DATABASE_URL/i;

/** Whether a value of that name is better hidden. */
export const looksSecret = (name: string): boolean => SECRET_NAME.test(name);

export const ServerTemplateInputSchema = TemplateConfigSchema.extend({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).nullable(),
  variables: z.array(TemplateVariableSchema).max(50),
}).superRefine((template, context) => {
  const refuse = (path: string, message: string) =>
    context.addIssue({ code: "custom", path: [path], message });
  if (template.type === "STDIO") {
    if (!template.command?.trim()) refuse("command", "A command is required.");
    if (template.command && placeholdersIn(template.command).length > 0) {
      refuse("command", "The command itself cannot be a value to fill in.");
    }
  } else if (!template.url?.trim()) {
    refuse("url", "An address is required.");
  }
  const forwarded = ForwardHeadersRecordSchema.safeParse(
    template.forward_headers,
  );
  if (!forwarded.success) {
    refuse("forward_headers", "One of the forwarded headers is not allowed.");
  }
});
export type ServerTemplateInput = z.infer<typeof ServerTemplateInputSchema>;

export const ServerTemplateSchema = z.object({
  uuid: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  type: McpServerTypeEnum,
  command: z.string().nullable(),
  variables: z.array(TemplateVariableSchema),
  /** The whole configuration, for the people who can change it. */
  config: TemplateConfigSchema.nullable(),
  canManage: z.boolean(),
  /** Whether the caller may add a server from it. */
  canUse: z.boolean(),
  owner: ResourceOwnerSchema.nullable(),
  /** Those the caller can see. */
  servers: z.array(
    z.object({
      uuid: z.string(),
      name: z.string(),
      missing: z.array(z.string()),
    }),
  ),
  /** All of them, those the caller cannot see included. */
  serverCount: z.number(),
  created_at: z.date(),
  updated_at: z.date(),
});
export type ServerTemplate = z.infer<typeof ServerTemplateSchema>;

const ServerUuidsSchema = z.array(z.string().uuid()).max(100);

export const CreateServerTemplateRequestSchema = z.object({
  template: ServerTemplateInputSchema,
  /** For the whole organisation: administrators only. */
  organisation: z.boolean().default(false),
  /** Existing servers that follow it from now on. */
  serverUuids: ServerUuidsSchema.default([]),
});
export type CreateServerTemplateRequest = z.infer<
  typeof CreateServerTemplateRequestSchema
>;

export const UpdateServerTemplateRequestSchema = z.object({
  uuid: z.string().uuid(),
  template: ServerTemplateInputSchema,
});
export type UpdateServerTemplateRequest = z.infer<
  typeof UpdateServerTemplateRequestSchema
>;

export const AttachServersRequestSchema = z.object({
  uuid: z.string().uuid(),
  serverUuids: ServerUuidsSchema.min(1),
});
export type AttachServersRequest = z.infer<typeof AttachServersRequestSchema>;

export const DraftServerTemplateRequestSchema = z.object({
  serverUuids: ServerUuidsSchema.min(1),
});
export type DraftServerTemplateRequest = z.infer<
  typeof DraftServerTemplateRequestSchema
>;

export const DraftServerTemplateResponseSchema = z.discriminatedUnion(
  "success",
  [
    z.object({
      success: z.literal(true),
      template: ServerTemplateInputSchema,
      /** What following the template would change for each server. */
      servers: z.array(
        z.object({
          uuid: z.string(),
          name: z.string(),
          changes: z.array(z.string()),
        }),
      ),
    }),
    z.object({ success: z.literal(false), message: z.string() }),
  ],
);
export type DraftServerTemplateResponse = z.infer<
  typeof DraftServerTemplateResponseSchema
>;

/** A server that was left as it is, and why. */
export const ServerLeftOutSchema = z.object({
  uuid: z.string(),
  name: z.string(),
  reason: z.string(),
});
export type ServerLeftOut = z.infer<typeof ServerLeftOutSchema>;

export const SaveServerTemplateResponseSchema = z.object({
  success: z.boolean(),
  message: z.string().optional(),
  uuid: z.string().optional(),
  /** Servers that run the new configuration. */
  updated: z.number().default(0),
  leftOut: z.array(ServerLeftOutSchema).default([]),
});
export type SaveServerTemplateResponse = z.infer<
  typeof SaveServerTemplateResponseSchema
>;

export const ServerTemplateActionResponseSchema = z.object({
  success: z.boolean(),
  message: z.string().optional(),
});
export type ServerTemplateActionResponse = z.infer<
  typeof ServerTemplateActionResponseSchema
>;
