import { z } from "zod";

/** Why it failed; an answer that is not valid MCP is summed up. */
export function reasonOf(error: unknown): string {
  if (error instanceof z.core.$ZodError) {
    const issues = error.issues.map(({ path, message }) =>
      path.length > 0 ? `${path.join(".")}: ${message}` : message,
    );
    const more = issues.length > 3 ? [`... and ${issues.length - 3} more`] : [];
    return [
      "The server gave an invalid answer:",
      ...issues.slice(0, 3),
      ...more,
    ].join("\n");
  }
  return error instanceof Error ? error.message : String(error);
}
