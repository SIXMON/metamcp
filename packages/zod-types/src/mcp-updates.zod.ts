import { z } from "zod";

/**
 * Versions and updates of MCP servers.
 *
 * MetaMCP recognises the package a STDIO server runs (npm through npx, PyPI
 * through uvx...), follows its registry or its git repository, and updates the
 * server by pinning another version in its arguments, after a trial start.
 */

// "git": installed from a repository; its versions are commits, or release
// tags once it is pinned to one
export const PackageRegistryEnum = z.enum(["npm", "pypi", "git"]);
export type PackageRegistry = z.infer<typeof PackageRegistryEnum>;

/** How the arguments of a server select the version of its package. */
export const VersionPinEnum = z.enum([
  // One exact version: only changes when the configuration does
  "exact",
  // A range, a tag such as "latest", or a git branch
  "range",
  "tag",
  // No version at all: the launcher picks one
  "none",
]);
export type VersionPin = z.infer<typeof VersionPinEnum>;

export const McpVersionStatusEnum = z.enum([
  "up_to_date",
  "update_available",
  // The installed version is not known (nothing pinned, not started yet)
  "unknown",
  // Not checked yet, or the last check failed
  "unchecked",
  "check_failed",
  // Nothing to follow: see `untrackedReason`
  "untracked",
]);
export type McpVersionStatus = z.infer<typeof McpVersionStatusEnum>;

export const UntrackedReasonEnum = z.enum([
  // Hosted elsewhere: only the version it reports is known
  "remote",
  // docker / podman run
  "container",
  // The package comes from a URL, a local folder...
  "not_from_registry",
  // The server names its own registry, which MetaMCP does not query
  "custom_registry",
  // A local program or a command MetaMCP cannot read
  "command",
]);
export type UntrackedReason = z.infer<typeof UntrackedReasonEnum>;

/**
 * The part of the version an update changes, as semantic versioning means
 * it: before 1.0, a change of the second number is a major one.
 */
export const VersionChangeEnum = z.enum(["patch", "minor", "major"]);
export type VersionChange = z.infer<typeof VersionChangeEnum>;

export const UpdatePolicyEnum = z.enum([
  // Tell about updates, install them on demand
  "notify",
  // Install them once tried and old enough
  "auto",
  // Do not check
  "ignore",
]);
export type UpdatePolicy = z.infer<typeof UpdatePolicyEnum>;

export const AdvisorySchema = z.object({
  id: z.string(),
  summary: z.string().nullable(),
  severity: z.string().nullable(),
  url: z.string().nullable(),
});
export type Advisory = z.infer<typeof AdvisorySchema>;

export const ChangedToolSchema = z.object({
  name: z.string(),
  // What differs: "description", "inputSchema", "annotations"...
  fields: z.array(z.string()),
  // Calls that worked may fail: a new required argument, a removed one...
  breaking: z.boolean(),
});
export type ChangedTool = z.infer<typeof ChangedToolSchema>;

/** What an update does to the tools of a server. */
export const ToolDiffSchema = z.object({
  added: z.array(z.string()),
  removed: z.array(z.string()),
  changed: z.array(ChangedToolSchema),
});
export type ToolDiff = z.infer<typeof ToolDiffSchema>;

export const VersionEventKindEnum = z.enum([
  // MetaMCP changed the version
  "updated",
  // It tried to and kept the previous one
  "update_failed",
  // An automatic update waits for someone's review
  "update_held",
  // The server changed by itself (hosted, or not pinned)
  "changed_upstream",
]);
export type VersionEventKind = z.infer<typeof VersionEventKindEnum>;

export const VersionEventSchema = z.object({
  uuid: z.string().uuid(),
  createdAt: z.date(),
  kind: VersionEventKindEnum,
  automatic: z.boolean(),
  actorName: z.string().nullable(),
  fromVersion: z.string().nullable(),
  toVersion: z.string().nullable(),
  toolDiff: ToolDiffSchema.nullable(),
  message: z.string().nullable(),
});
export type VersionEvent = z.infer<typeof VersionEventSchema>;

/** A trial start or an update in progress, or how the last one ended. */
export const UpdateJobSchema = z.object({
  kind: z.enum(["trial", "update"]),
  state: z.enum(["running", "succeeded", "failed"]),
  version: z.string(),
  startedAt: z.date(),
  finishedAt: z.date().nullable(),
  toolDiff: ToolDiffSchema.nullable(),
  toolCount: z.number().nullable(),
  error: z.string().nullable(),
});
export type UpdateJob = z.infer<typeof UpdateJobSchema>;

export const McpServerVersionSchema = z.object({
  serverUuid: z.string().uuid(),
  serverName: z.string(),
  status: McpVersionStatusEnum,
  untrackedReason: UntrackedReasonEnum.nullable(),
  // Hidden (null) from people the server is only shared with for use
  registry: PackageRegistryEnum.nullable(),
  packageName: z.string().nullable(),
  pin: VersionPinEnum.nullable(),
  currentVersion: z.string().nullable(),
  // What the server says of itself; often not the version of its package
  reportedVersion: z.string().nullable(),
  latestVersion: z.string().nullable(),
  latestPublishedAt: z.date().nullable(),
  // How many commits the latest version adds, for a server installed from git
  commitsBehind: z.number().nullable(),
  change: VersionChangeEnum.nullable(),
  // The latest version was skipped
  skipped: z.boolean(),
  deprecated: z.string().nullable(),
  advisories: z.array(AdvisorySchema),
  packageUrl: z.string().nullable(),
  repositoryUrl: z.string().nullable(),
  policy: UpdatePolicyEnum,
  autoLevel: VersionChangeEnum,
  // An automatic update that was tried and waits for a review
  heldVersion: z.string().nullable(),
  checkedAt: z.date().nullable(),
  checkError: z.string().nullable(),
  job: UpdateJobSchema.nullable(),
  // Whether the caller may update this server and change its policy
  canUpdate: z.boolean(),
  // The template that decides its version, for all the servers that follow it
  template: z.object({ name: z.string(), serverCount: z.number() }).nullable(),
});
export type McpServerVersion = z.infer<typeof McpServerVersionSchema>;

export const McpServerVersionDetailsSchema = McpServerVersionSchema.extend({
  events: z.array(VersionEventSchema),
});
export type McpServerVersionDetails = z.infer<
  typeof McpServerVersionDetailsSchema
>;

export const PackageReleaseSchema = z.object({
  version: z.string(),
  publishedAt: z.date().nullable(),
  prerelease: z.boolean(),
  // Deprecated (npm) or yanked (PyPI)
  withdrawn: z.boolean(),
  // The first line of the message, for a commit
  title: z.string().optional(),
});
export type PackageRelease = z.infer<typeof PackageReleaseSchema>;

export const ServerVersionRequestSchema = z.object({
  uuid: z.string().uuid(),
});

/** Versions end up in the arguments of a command: nothing else gets in. */
export const PackageVersionSchema = z
  .string()
  .max(100)
  .regex(/^[0-9A-Za-z][0-9A-Za-z.+!_-]*$/, "Not a version");

export const ServerVersionTargetSchema = z.object({
  uuid: z.string().uuid(),
  version: PackageVersionSchema,
});
export type ServerVersionTarget = z.infer<typeof ServerVersionTargetSchema>;

export const UpdateServerVersionRequestSchema =
  ServerVersionTargetSchema.extend({
    // Install a version whose trial start failed
    withoutTrial: z.boolean().default(false),
  });
export type UpdateServerVersionRequest = z.infer<
  typeof UpdateServerVersionRequestSchema
>;

export const SetUpdatePolicyRequestSchema = z.object({
  uuid: z.string().uuid(),
  policy: UpdatePolicyEnum.optional(),
  autoLevel: VersionChangeEnum.optional(),
  // A version not to be told about; null to forget it
  skippedVersion: PackageVersionSchema.nullable().optional(),
});
export type SetUpdatePolicyRequest = z.infer<
  typeof SetUpdatePolicyRequestSchema
>;

/** Instance-wide settings, for administrators. */
export const UpdateSettingsSchema = z.object({
  // Hours between two checks of a server; 0 only checks on demand
  checkIntervalHours: z.number().int().min(0).max(720),
  // Automatic updates wait for a version to be this old: malicious releases
  // are usually found and withdrawn within days
  minReleaseAgeDays: z.number().int().min(0).max(365),
  // Automatic updates that change tools wait for a review when they remove
  // or break one ("breaking"), or change anything at all ("any")
  holdOn: z.enum(["breaking", "any"]),
  // Look up known vulnerabilities on osv.dev
  checkVulnerabilities: z.boolean(),
});
export type UpdateSettings = z.infer<typeof UpdateSettingsSchema>;

export const DEFAULT_UPDATE_SETTINGS: UpdateSettings = {
  checkIntervalHours: 24,
  minReleaseAgeDays: 7,
  holdOn: "breaking",
  checkVulnerabilities: true,
};

export const McpUpdateResultSchema = z.object({
  success: z.boolean(),
  message: z.string().optional(),
});
export type McpUpdateResult = z.infer<typeof McpUpdateResultSchema>;

export const CheckUpdatesResponseSchema = McpUpdateResultSchema.extend({
  checked: z.number(),
  failed: z.number(),
});
export type CheckUpdatesResponse = z.infer<typeof CheckUpdatesResponseSchema>;
