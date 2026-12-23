/** Upper bound on the pages read from one upstream list. */
export const MAX_UPSTREAM_PAGES = 100;

/**
 * Every page of an upstream list. MetaMCP merges the lists of several
 * servers, so it cannot hand their cursors to its clients: it reads each
 * list to the end.
 */
export async function collectPages<T>(
  fetchPage: (cursor: string | undefined) => Promise<{
    items: T[] | undefined;
    nextCursor?: string;
  }>,
): Promise<T[]> {
  const items: T[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await fetchPage(cursor);
    items.push(...(page.items ?? []));
    cursor = page.nextCursor;
    // A server repeating its cursor would loop forever
    if (cursor && seenCursors.has(cursor)) break;
    if (cursor) seenCursors.add(cursor);
  } while (cursor && seenCursors.size < MAX_UPSTREAM_PAGES);
  return items;
}
