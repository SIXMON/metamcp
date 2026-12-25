import { z } from "zod";

/** fetch() only says "fetch failed": what happened is in the cause. */
function withCause(error: Error): string {
  const { message, cause } = error;
  if (!(cause instanceof Error)) return message;
  // One error per address tried, under a cause without a message
  const { code } = cause as NodeJS.ErrnoException;
  const detail = cause.message || code;
  return detail && !message.includes(detail)
    ? `${message}: ${detail}`
    : message;
}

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
  return error instanceof Error ? withCause(error) : String(error);
}
