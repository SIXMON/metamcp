import type {
  DatabaseMcpServer,
  McpServerVersion,
  UpdateJob,
} from "@repo/zod-types";

import type { McpServerUpdateRow } from "../../db/repositories/mcp-server-updates.repo";
import { type PackageLaunch, parseServerLaunch } from "./package-launch";
import { packagePage } from "./registries";
import { supersedes, versionChange } from "./versions";

/**
 * What is stored about the package `launch` runs: undefined for facts about
 * the package the server ran before it was edited.
 */
export const factsOf = (
  row: McpServerUpdateRow | undefined,
  launch: PackageLaunch,
): McpServerUpdateRow | undefined =>
  row && row.registry === launch.registry && row.package_name === launch.name
    ? row
    : undefined;

/** The versions of a server, as shown to someone who may edit it or not. */
export function describeServerVersion(options: {
  server: DatabaseMcpServer;
  row: McpServerUpdateRow | undefined;
  reportedVersion: string | undefined;
  job: UpdateJob | undefined;
  /** Without it, nothing that comes from the arguments is told. */
  canSeeConfiguration: boolean;
  canUpdate: boolean;
  template: McpServerVersion["template"];
}): McpServerVersion {
  const { server, row, canSeeConfiguration } = options;
  const launch = parseServerLaunch(server);

  const common = {
    serverUuid: server.uuid,
    serverName: server.name,
    reportedVersion: options.reportedVersion ?? null,
    policy: row?.policy ?? "notify",
    autoLevel: row?.auto_level ?? "minor",
    canUpdate: options.canUpdate && launch.tracked,
    template: options.template,
  } as const;

  if (!launch.tracked) {
    return {
      ...common,
      status: "untracked",
      untrackedReason: launch.reason,
      registry: null,
      packageName: null,
      pin: null,
      currentVersion: null,
      latestVersion: null,
      latestPublishedAt: null,
      change: null,
      skipped: false,
      deprecated: null,
      advisories: [],
      packageUrl: null,
      repositoryUrl: null,
      heldVersion: null,
      checkedAt: null,
      checkError: null,
      job: null,
    };
  }

  const facts = factsOf(row, launch);
  const current = launch.version ?? facts?.installed_version ?? null;
  const latest = facts?.latest_version ?? null;
  const isAssessed = current !== null && facts?.assessed_version === current;
  const isWithdrawn = isAssessed && Boolean(facts?.deprecated);
  const isBehind =
    current !== null &&
    latest !== null &&
    supersedes(launch.registry, latest, current, isWithdrawn);
  const status = !latest
    ? row?.check_error
      ? "check_failed"
      : "unchecked"
    : current === null
      ? "unknown"
      : isBehind
        ? "update_available"
        : "up_to_date";
  const held = facts?.held_version ?? null;

  return {
    ...common,
    status,
    untrackedReason: null,
    pin: launch.pin,
    currentVersion: current,
    latestVersion: latest,
    latestPublishedAt: facts?.latest_published_at ?? null,
    change:
      isBehind && current && latest
        ? versionChange(launch.registry, current, latest)
        : null,
    skipped: latest !== null && facts?.skipped_version === latest,
    checkedAt: facts?.checked_at ?? null,
    heldVersion:
      held && current && supersedes(launch.registry, held, current, isWithdrawn)
        ? held
        : null,
    ...(canSeeConfiguration
      ? {
          registry: launch.registry,
          packageName: launch.name,
          deprecated: isAssessed ? (facts?.deprecated ?? null) : null,
          advisories: isAssessed ? (facts?.advisories ?? []) : [],
          packageUrl: packagePage(launch.registry, launch.name, null),
          repositoryUrl: facts?.repository_url ?? null,
          checkError: row?.check_error ?? null,
          job: options.job ?? null,
        }
      : {
          registry: null,
          packageName: null,
          deprecated: null,
          advisories: [],
          packageUrl: null,
          repositoryUrl: null,
          checkError: null,
          job: null,
        }),
  };
}
