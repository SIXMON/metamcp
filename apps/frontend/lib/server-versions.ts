import type { RouterOutputs } from "@/lib/trpc";

export type ServerVersion =
  RouterOutputs["frontend"]["mcpUpdates"]["list"][number];
export type ServerVersionDetails =
  RouterOutputs["frontend"]["mcpUpdates"]["get"];
export type VersionEvent = ServerVersionDetails["events"][number];

/** A newer version is out, and nobody chose to skip it. */
export const hasUpdate = (server: ServerVersion): boolean =>
  server.status === "update_available" && !server.skipped;

/** Something is wrong, or waits for a decision, whatever is out. */
export const needsAttention = (server: ServerVersion): boolean =>
  server.heldVersion !== null ||
  server.advisories.length > 0 ||
  server.deprecated !== null ||
  server.status === "check_failed";

/** The launcher picks the version: another one can start at any time. */
export const isUnpinned = (server: ServerVersion): boolean =>
  server.pin !== null && server.pin !== "exact";

export const isWorking = (server: ServerVersion | undefined): boolean =>
  server?.job?.state === "running";

/** Whether a version is a commit, for servers installed from git. */
export const isCommit = (version: string | null): boolean =>
  version !== null && /^[0-9a-f]{40}$/.test(version);

/** A version as people write it: commits are known by their first digits. */
export const shortVersion = (version: string): string =>
  isCommit(version) ? version.slice(0, 7) : version;

/**
 * Splits `to` where it starts to differ from `from`, at a whole number:
 * 1.4.2 -> 1.5.0 gives ["1.", "5.0"].
 */
export function splitVersionChange(
  from: string | null,
  to: string,
): [same: string, changed: string] {
  // Two commits have nothing in common to compare
  if (!from || isCommit(to)) return ["", shortVersion(to)];
  const parts = to.split(/(?<=[.+-])/);
  const previous = from.split(/(?<=[.+-])/);
  const first = parts.findIndex(
    (part, index) =>
      part.replace(/[.+-]$/, "") !== previous[index]?.replace(/[.+-]$/, ""),
  );
  if (first === -1) return [to, ""];
  return [parts.slice(0, first).join(""), parts.slice(first).join("")];
}
