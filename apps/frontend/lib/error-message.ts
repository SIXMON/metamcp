/**
 * A message fit for a notification. When a server answers something that is
 * not valid MCP, the message is the whole list of problems as JSON: only the
 * first one is kept, with the number of others.
 */
export function errorMessage(error: unknown): string {
  const issues = (error as { issues?: unknown } | null)?.issues;
  if (Array.isArray(issues) && issues.length > 0) {
    const { path, message } = issues[0] as {
      path?: PropertyKey[];
      message?: string;
    };
    const first = [path?.map(String).join("."), message]
      .filter(Boolean)
      .join(": ");
    return issues.length > 1 ? `${first} (+${issues.length - 1})` : first;
  }
  return error instanceof Error ? error.message : String(error);
}
