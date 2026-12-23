import { z } from "zod";

/**
 * The values a server template asks for each server: `{{NAME}}` in its
 * configuration.
 */

const VARIABLE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

export const TemplateVariableSchema = z.object({
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  description: z.string().trim().max(300).default(""),
  /** Hidden while it is typed and shown. */
  secret: z.boolean().default(true),
  /** Left empty, what it is part of is left out. */
  optional: z.boolean().default(false),
});
export type TemplateVariable = z.infer<typeof TemplateVariableSchema>;

/** The values written in `text`, in order. */
export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(VARIABLE)].map((match) => match[1] as string);
}

export function replacePlaceholders(
  text: string,
  replace: (name: string) => string,
): string {
  return text.replace(VARIABLE, (_match, name: string) => replace(name));
}

/** What a server shows of the template it follows. */
export const ServerTemplateLinkSchema = z.object({
  uuid: z.string(),
  name: z.string(),
  variables: z.array(TemplateVariableSchema),
  canManage: z.boolean(),
  /** Values its template asks for since, and that it does not have. */
  missing: z.array(z.string()),
  serverCount: z.number(),
});
export type ServerTemplateLink = z.infer<typeof ServerTemplateLinkSchema>;
