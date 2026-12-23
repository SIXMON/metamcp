import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import {
  type AccessPrincipal,
  type Advisory,
  type DatabaseMcpServer,
  type PackageRelease,
  placeholdersIn,
  type ToolDiff,
  type UpdateJob,
} from "@repo/zod-types";

import logger from "@/utils/logger";

import { mcpServersRepository } from "../../db/repositories";
import { mcpServerSnapshotsRepository } from "../../db/repositories/mcp-server-snapshots.repo";
import {
  type McpServerUpdateRow,
  mcpServerUpdatesRepository,
} from "../../db/repositories/mcp-server-updates.repo";
import { serverTemplatesRepository } from "../../db/repositories/server-templates.repo";
import { usersRepository } from "../../db/repositories/users.repo";
import { activityLog } from "../activity/activity-log.service";
import { configService } from "../config.service";
import { applyServerConfiguration } from "../metamcp/server-changed";
import type { SnapshotListener } from "../metamcp/server-snapshots";
import { convertDbServerToParams, resolveEnvVariables } from "../metamcp/utils";
import {
  type AppliedTemplate,
  applyTemplate,
} from "../server-templates/template.service";
import { renderTemplate } from "../server-templates/template-config";
import { fetchRepository } from "./git-repository";
import { installedVersion } from "./installed-version";
import { type PackageLaunch, parseServerLaunch } from "./package-launch";
import {
  fetchAdvisories,
  fetchPackage,
  type PackageInfo,
  RegistryError,
} from "./registries";
import {
  canonical,
  capDiff,
  diffTools,
  isBreakingDiff,
  isEmptyDiff,
} from "./tool-diff";
import { TrialError, tryServer } from "./trial";
import { factsOf } from "./version-view";
import { automaticTarget, isCommit, supersedes } from "./versions";

/** A request that cannot be done, with a message for the user. */
export class UpdateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpdateError";
  }
}

const SYSTEM = { kind: "system", label: "MCP server updates" } as const;
const CHANGED_MEANWHILE =
  "The configuration of this server changed in the meantime. Try again.";
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// How long the outcome of a trial or an update stays shown
const JOB_KEPT_MS = HOUR_MS;

interface Job extends UpdateJob {
  /** The arguments that were tried, to install exactly those. */
  args: string[];
}

interface Install {
  server: DatabaseMcpServer;
  launch: PackageLaunch;
  version: string;
  toolDiff: ToolDiff | null;
  /** Who asked for it; undefined for an automatic update. */
  principal?: AccessPrincipal;
}

const target = (server: { uuid: string; name: string }) => ({
  type: "mcp_server",
  id: server.uuid,
  label: server.name,
});

/** The first line: the output of the server that follows can hold secrets. */
const firstLine = (message: string) => message.split("\n", 1)[0].slice(0, 300);

const messageOf = (error: unknown): string => {
  if (
    error instanceof RegistryError ||
    error instanceof TrialError ||
    error instanceof UpdateError
  ) {
    return error.message;
  }
  logger.error("MCP server update failed:", error);
  return "Internal server error";
};

class McpUpdateService {
  private readonly jobs = new Map<string, Job>();

  jobOf(serverUuid: string): UpdateJob | undefined {
    const job = this.jobs.get(serverUuid);
    if (
      job?.finishedAt &&
      Date.now() - job.finishedAt.getTime() > JOB_KEPT_MS
    ) {
      this.jobs.delete(serverUuid);
      return undefined;
    }
    if (!job) return undefined;
    const { args: _args, ...shown } = job;
    return shown;
  }

  private launchOf(server: DatabaseMcpServer): PackageLaunch {
    const launch = parseServerLaunch(server);
    if (!launch.tracked) {
      throw new UpdateError(
        "The version of this server is not managed by MetaMCP.",
      );
    }
    return launch;
  }

  /** The version a server runs, null when it cannot be told. */
  private async currentVersion(
    server: DatabaseMcpServer,
    launch: PackageLaunch,
  ): Promise<string | null> {
    if (launch.version) return launch.version;
    return installedVersion(launch, server, this.environmentOf(server));
  }

  /** The variables a server starts with. */
  private environmentOf(server: DatabaseMcpServer): Record<string, string> {
    return {
      ...getDefaultEnvironment(),
      ...resolveEnvVariables(server.env ?? {}),
    };
  }

  /** What the registry, or the repository, of a server knows of its package. */
  private async packageInfo(
    server: DatabaseMcpServer,
    launch: PackageLaunch,
    options: { fresh?: boolean } = {},
  ): Promise<PackageInfo> {
    if (!launch.git) {
      return fetchPackage(launch.registry, launch.name, options);
    }
    return fetchRepository(
      {
        source: launch.git,
        current: await this.currentVersion(server, launch),
        owner: server.uuid,
        env: this.environmentOf(server),
      },
      options,
    );
  }

  /**
   * Asks the registry about the package of a server. Returns what it knows,
   * undefined when there is nothing to follow; throws RegistryError.
   */
  async check(
    server: DatabaseMcpServer,
    options: { fresh?: boolean } = {},
  ): Promise<{ info: PackageInfo; current: string | null } | undefined> {
    const launch = parseServerLaunch(server);
    if (!launch.tracked) return undefined;

    const attemptedAt = new Date();
    const row = await mcpServerUpdatesRepository.findByServerUuid(server.uuid);
    const known = factsOf(row, launch);
    const identity = { registry: launch.registry, package_name: launch.name };
    // What was known of another package is of no use for this one
    const reset = known
      ? {}
      : {
          installed_version: null,
          latest_version: null,
          latest_published_at: null,
          commits_behind: null,
          assessed_version: null,
          deprecated: null,
          advisories: [],
          repository_url: null,
          skipped_version: null,
          held_version: null,
          checked_at: null,
        };

    let info: PackageInfo;
    try {
      info = await this.packageInfo(server, launch, options);
    } catch (error) {
      await mcpServerUpdatesRepository.save(server.uuid, {
        ...identity,
        ...reset,
        attempted_at: attemptedAt,
        check_error: messageOf(error),
      });
      throw error;
    }

    const current = await this.currentVersion(server, launch);
    const latest = info.latest;
    await mcpServerUpdatesRepository.save(server.uuid, {
      ...identity,
      ...reset,
      installed_version: launch.version ? null : current,
      latest_version: latest,
      latest_published_at:
        info.releases.find(({ version }) => version === latest)?.publishedAt ??
        null,
      commits_behind: info.commitsBehind ?? null,
      assessed_version: current,
      deprecated: (current && info.withdrawn.get(current)) || null,
      advisories: current
        ? await this.advisoriesOf(launch, current, known)
        : [],
      repository_url: info.repositoryUrl,
      attempted_at: attemptedAt,
      checked_at: new Date(),
      check_error: null,
    });

    // A branch may move every day: being late on it is told once
    const isKnownLate =
      latest && isCommit(latest) && (known?.commits_behind ?? 0) > 0;
    if (
      current &&
      latest &&
      latest !== known?.latest_version &&
      latest !== known?.skipped_version &&
      info.commitsBehind !== 0 &&
      !isKnownLate &&
      supersedes(launch.registry, latest, current, info.withdrawn.has(current))
    ) {
      await activityLog.record({
        actor: SYSTEM,
        action: "mcp_server.update_available",
        target: target(server),
        details: { package: launch.name, from: current, to: latest },
      });
    }
    return { info, current };
  }

  private async advisoriesOf(
    launch: PackageLaunch,
    version: string,
    known: McpServerUpdateRow | undefined,
  ): Promise<Advisory[]> {
    const { checkVulnerabilities } = await configService.getMcpUpdateSettings();
    // Known by released version, not by commit
    if (!checkVulnerabilities || launch.git) return [];
    try {
      return await fetchAdvisories(launch.registry, launch.name, version);
    } catch (error) {
      logger.warn(
        `Could not look up the vulnerabilities of ${launch.name} ${version}: ${messageOf(error)}`,
      );
      return known?.assessed_version === version ? known.advisories : [];
    }
  }

  /** Checks a server that was just added or changed, unless checks are off. */
  checkInBackground(server: DatabaseMcpServer): void {
    const run = async () => {
      if (!parseServerLaunch(server).tracked) return;
      const [settings, row] = await Promise.all([
        configService.getMcpUpdateSettings(),
        mcpServerUpdatesRepository.findByServerUuid(server.uuid),
      ]);
      if (settings.checkIntervalHours === 0 || row?.policy === "ignore") return;
      await this.check(server);
    };
    run().catch((error) => {
      logger.warn(
        `Could not check the version of MCP server ${server.name}: ${messageOf(error)}`,
      );
    });
  }

  async releases(server: DatabaseMcpServer): Promise<PackageRelease[]> {
    const launch = this.launchOf(server);
    try {
      const info = await this.packageInfo(server, launch);
      return info.releases.slice(0, 100);
    } catch (error) {
      throw new UpdateError(messageOf(error));
    }
  }

  /** Whether the version exists: it goes into the arguments of a command. */
  private async assertReleased(
    server: DatabaseMcpServer,
    launch: PackageLaunch,
    version: string,
  ): Promise<void> {
    // Older than those listed, to go back to: the trial tells if it exists
    if (launch.git && isCommit(version)) return;
    const info = await this.packageInfo(server, launch);
    if (!info.releases.some((release) => release.version === version)) {
      throw new UpdateError(`${launch.name} has no version ${version}.`);
    }
  }

  /**
   * Starts `version` of a server aside and compares its tools with those of
   * the version in use (null when that one does not start any more).
   */
  private async runTrial(
    server: DatabaseMcpServer,
    launch: PackageLaunch,
    version: string,
  ): Promise<{ tools: Tool[]; toolDiff: ToolDiff | null }> {
    const params = await convertDbServerToParams({
      ...server,
      args: launch.withVersion(version),
    });
    if (!params) throw new UpdateError("This server cannot be started.");
    const { tools } = await tryServer(params);

    const snapshot = await mcpServerSnapshotsRepository.findByServerUuid(
      server.uuid,
    );
    let before = snapshot?.tools;
    if (!before) {
      const current = await convertDbServerToParams(server);
      before = current
        ? await tryServer(current).then(
            (trial) => trial.tools,
            () => undefined,
          )
        : undefined;
    }
    return { tools, toolDiff: before ? diffTools(before, tools) : null };
  }

  private beginJob(
    server: DatabaseMcpServer,
    kind: UpdateJob["kind"],
    version: string,
    args: string[],
  ): Job {
    if (this.jobs.get(server.uuid)?.state === "running") {
      throw new UpdateError(
        "Another version of this server is already being tried or installed.",
      );
    }
    const job: Job = {
      kind,
      state: "running",
      version,
      args,
      startedAt: new Date(),
      finishedAt: null,
      toolDiff: null,
      toolCount: null,
      error: null,
    };
    this.jobs.set(server.uuid, job);
    return job;
  }

  /** Runs `task` as `job`; never rejects. */
  private async runJob(job: Job, task: () => Promise<void>): Promise<void> {
    try {
      await task();
      job.state = "succeeded";
    } catch (error) {
      job.state = "failed";
      job.error = messageOf(error);
    } finally {
      job.finishedAt = new Date();
    }
  }

  private async trialForJob(
    job: Job,
    server: DatabaseMcpServer,
    launch: PackageLaunch,
  ): Promise<void> {
    const trial = await this.runTrial(server, launch, job.version);
    job.toolDiff = trial.toolDiff;
    job.toolCount = trial.tools.length;
  }

  /** Tries a version in the background; follow it with jobOf(). */
  async startTrial(server: DatabaseMcpServer, version: string): Promise<void> {
    const launch = this.launchOf(server);
    const job = this.beginJob(
      server,
      "trial",
      version,
      launch.withVersion(version),
    );
    void this.runJob(job, async () => {
      await this.assertReleased(server, launch, version);
      await this.trialForJob(job, server, launch);
    });
  }

  /**
   * Installs a version in the background; follow it with jobOf(). It is tried
   * first, unless it just was or `withoutTrial` is set.
   */
  async startUpdate(
    server: DatabaseMcpServer,
    version: string,
    principal: AccessPrincipal,
    options: { withoutTrial: boolean },
  ): Promise<void> {
    const launch = this.launchOf(server);
    const args = launch.withVersion(version);
    if (JSON.stringify(args) === JSON.stringify(server.args)) {
      throw new UpdateError(`This server already runs version ${version}.`);
    }
    const last = this.jobs.get(server.uuid);
    const tried =
      last?.kind === "trial" &&
      last.state === "succeeded" &&
      JSON.stringify(last.args) === JSON.stringify(args)
        ? last
        : undefined;

    const job = this.beginJob(server, "update", version, args);
    void this.runJob(job, async () => {
      try {
        await this.assertReleased(server, launch, version);
        if (tried) {
          job.toolDiff = tried.toolDiff;
          job.toolCount = tried.toolCount;
        } else if (!options.withoutTrial) {
          await this.trialForJob(job, server, launch);
        }
        await this.install({
          server,
          launch,
          version,
          toolDiff: job.toolDiff,
          principal,
        });
      } catch (error) {
        await this.recordFailure(server, launch, version, error, principal);
        throw error;
      }
    });
  }

  /** Pins `version` in the arguments of the server and puts it in service. */
  private async install(options: Install): Promise<void> {
    const { server, launch, version, toolDiff, principal } = options;
    const concerned = server.template_uuid
      ? await serverTemplatesRepository.findServers([server.template_uuid])
      : [server];
    const versions = new Map<string, string | null>();
    for (const one of concerned) {
      const own = parseServerLaunch(one);
      if (own.tracked) {
        versions.set(one.uuid, await this.currentVersion(one, own));
      }
    }
    const { changed, leftOut } = server.template_uuid
      ? await this.replaceTemplateVersion(server, launch, version)
      : await this.replaceVersion(server, launch, version);

    const actorName = await this.nameOf(principal);
    for (const { before, after } of changed) {
      const from = versions.get(before.uuid) ?? null;
      await mcpServerUpdatesRepository.save(before.uuid, {
        held_version: null,
      });
      await mcpServerUpdatesRepository.addEvent({
        mcp_server_uuid: before.uuid,
        kind: "updated",
        automatic: !principal,
        actor_name: actorName,
        from_version: from,
        to_version: version,
        // It was tried on that one only
        tool_diff: before.uuid === server.uuid ? toolDiff : null,
      });
      await activityLog.record({
        actor: principal ?? SYSTEM,
        action: "mcp_server.version_updated",
        target: target(before),
        details: {
          package: launch.name,
          from,
          to: version,
          automatic: !principal,
        },
      });
      logger.info(
        `MCP server ${before.name} (${before.uuid}): ${launch.name} ${from ?? "?"} -> ${version}`,
      );
      // The deprecation and vulnerabilities known were those of the old version
      await this.check(after).catch(() => undefined);
    }
    // Once what the others run is recorded
    const own = leftOut.find(({ uuid }) => uuid === server.uuid);
    if (own) throw new UpdateError(own.reason);
  }

  private async replaceVersion(
    server: DatabaseMcpServer,
    launch: PackageLaunch,
    version: string,
  ): Promise<AppliedTemplate> {
    const after = await mcpServersRepository.replaceArgs(
      server,
      launch.withVersion(version),
    );
    if (!after) throw new UpdateError(CHANGED_MEANWHILE);
    await applyServerConfiguration(after, { resetErrors: true });
    return { changed: [{ before: server, after }], leftOut: [] };
  }

  /** The version is that of the template: all its servers change with it. */
  private async replaceTemplateVersion(
    server: DatabaseMcpServer,
    launch: PackageLaunch,
    version: string,
  ): Promise<AppliedTemplate> {
    const [template, current] = await Promise.all([
      serverTemplatesRepository.findByUuid(server.template_uuid ?? ""),
      mcpServersRepository.findByUuid(server.uuid),
    ]);
    if (!template || current?.template_uuid !== template.uuid)
      throw new UpdateError(CHANGED_MEANWHILE);
    const shared = parseServerLaunch(template);
    if (
      !shared.tracked ||
      shared.name !== launch.name ||
      placeholdersIn(shared.spec).length > 0
    ) {
      throw new UpdateError(
        "The version of this server is one of its own values: change it there.",
      );
    }
    const args = shared.withVersion(version);
    // Before anything changes for the others
    const rendering = renderTemplate(
      { ...template, args },
      current.template_values,
    );
    if (!rendering.ok) throw new UpdateError(rendering.reason);
    const updated = await serverTemplatesRepository.replaceArgs(template, args);
    if (!updated) throw new UpdateError(CHANGED_MEANWHILE);
    return applyTemplate(
      updated,
      await serverTemplatesRepository.findServers([updated.uuid]),
    );
  }

  private async recordFailure(
    server: DatabaseMcpServer,
    launch: PackageLaunch,
    version: string,
    error: unknown,
    principal?: AccessPrincipal,
  ): Promise<void> {
    const message = messageOf(error);
    const from = await this.currentVersion(server, launch);
    await mcpServerUpdatesRepository.addEvent({
      mcp_server_uuid: server.uuid,
      kind: "update_failed",
      automatic: !principal,
      actor_name: await this.nameOf(principal),
      from_version: from,
      to_version: version,
      message,
    });
    await activityLog.record({
      actor: principal ?? SYSTEM,
      action: "mcp_server.version_update_failed",
      target: target(server),
      outcome: "failure",
      details: {
        package: launch.name,
        from,
        to: version,
        automatic: !principal,
        reason: firstLine(message),
      },
    });
  }

  private async nameOf(
    principal: AccessPrincipal | undefined,
  ): Promise<string | null> {
    if (!principal) return null;
    const user = await usersRepository
      .findById(principal.userId)
      .catch(() => undefined);
    return user?.name || user?.email || null;
  }

  /**
   * Updates a server whose policy is "auto" when a version its owner accepts
   * is out. A version that does not start, or that changes the tools more
   * than the settings allow, waits for a review and is not tried again.
   */
  async updateAutomatically(
    server: DatabaseMcpServer,
    checked: { info: PackageInfo; current: string | null },
  ): Promise<void> {
    await (
      await this.startAutomaticUpdate(server, checked)
    )?.done;
  }

  /** Answers once the update has begun, if there is one to install. */
  private async startAutomaticUpdate(
    server: DatabaseMcpServer,
    checked: { info: PackageInfo; current: string | null },
  ): Promise<{ done: Promise<void> } | undefined> {
    const launch = this.launchOf(server);
    const { info, current } = checked;
    const [settings, row] = await Promise.all([
      configService.getMcpUpdateSettings(),
      mcpServerUpdatesRepository.findByServerUuid(server.uuid),
    ]);
    if (row?.policy !== "auto" || !current || !info.latest) return undefined;
    if (info.commitsBehind === 0) return undefined;

    const last = await mcpServerUpdatesRepository.lastUpdate(server.uuid);
    const wentBack =
      last?.from_version &&
      !last.automatic &&
      last.to_version === current &&
      supersedes(
        launch.registry,
        last.from_version,
        current,
        info.withdrawn.has(current),
      );
    const version = automaticTarget({
      registry: launch.registry,
      releases: info.releases,
      current,
      currentWithdrawn: info.withdrawn.has(current),
      latest: info.latest,
      level: row.auto_level,
      minAgeMs: settings.minReleaseAgeDays * DAY_MS,
      skipped: row.skipped_version,
      passedOver: wentBack
        ? { upTo: last.from_version as string, at: last.created_at }
        : null,
    });
    if (!version || (await this.isHeld(server, version))) return undefined;

    const hold = (reason: string, toolDiff: ToolDiff | null) =>
      this.holdUpdate(server, launch, { current, version, reason, toolDiff });

    if (settings.checkVulnerabilities && !launch.git) {
      // Unreachable: try again at the next check rather than guess
      const advisories = await fetchAdvisories(
        launch.registry,
        launch.name,
        version,
      );
      if (advisories.some(({ id }) => id.startsWith("MAL-"))) {
        await hold("This version is reported as malicious.", null);
        return undefined;
      }
    }

    const job = this.beginJob(
      server,
      "update",
      version,
      launch.withVersion(version),
    );
    const done = this.runJob(job, async () => {
      try {
        await this.trialForJob(job, server, launch);
        const { toolDiff } = job;
        if (!toolDiff) {
          await hold(
            "The tools of the version in use could not be read, so nothing was compared.",
            null,
          );
        } else if (
          settings.holdOn === "any"
            ? !isEmptyDiff(toolDiff)
            : isBreakingDiff(toolDiff)
        ) {
          await hold("This version changes the tools of the server.", toolDiff);
        } else {
          await this.install({ server, launch, version, toolDiff });
        }
      } catch (error) {
        await mcpServerUpdatesRepository.save(server.uuid, {
          held_version: version,
        });
        await this.recordFailure(server, launch, version, error);
        throw error;
      }
    });
    return { done };
  }

  /** Whether a version waits for a review, for a server it would change. */
  private async isHeld(
    server: DatabaseMcpServer,
    version: string,
  ): Promise<boolean> {
    const concerned = server.template_uuid
      ? await serverTemplatesRepository.findServers([server.template_uuid])
      : [server];
    const rows = await mcpServerUpdatesRepository.findByServerUuids(
      concerned.map(({ uuid }) => uuid),
    );
    return [...rows.values()].some((row) => row.held_version === version);
  }

  /**
   * The same after a check that someone asked for: it goes on once they have
   * their answer, and shows as a job from then on.
   */
  async updateInBackground(
    server: DatabaseMcpServer,
    checked: { info: PackageInfo; current: string | null },
  ): Promise<void> {
    try {
      await this.startAutomaticUpdate(server, checked);
    } catch (error) {
      logger.warn(
        `Automatic update of MCP server ${server.name} (${server.uuid}) could not start: ${messageOf(error)}`,
      );
    }
  }

  private async holdUpdate(
    server: DatabaseMcpServer,
    launch: PackageLaunch,
    held: {
      current: string;
      version: string;
      reason: string;
      toolDiff: ToolDiff | null;
    },
  ): Promise<void> {
    const { current, version, reason, toolDiff } = held;
    // Nothing was installed: the version shows as held, not as a job
    this.jobs.delete(server.uuid);
    await mcpServerUpdatesRepository.save(server.uuid, {
      held_version: version,
    });
    await mcpServerUpdatesRepository.addEvent({
      mcp_server_uuid: server.uuid,
      kind: "update_held",
      automatic: true,
      from_version: current,
      to_version: version,
      tool_diff: toolDiff,
      message: reason,
    });
    await activityLog.record({
      actor: SYSTEM,
      action: "mcp_server.version_update_held",
      target: target(server),
      details: { package: launch.name, from: current, to: version, reason },
    });
  }

  /** Once a server that pins no version started, the one it runs is known. */
  private async noticeInstalledVersion(serverUuid: string): Promise<void> {
    const server = await mcpServersRepository.findByUuid(serverUuid);
    if (!server) return;
    const launch = parseServerLaunch(server);
    if (!launch.tracked || launch.version) return;

    const [current, row] = await Promise.all([
      this.currentVersion(server, launch),
      mcpServerUpdatesRepository.findByServerUuid(serverUuid),
    ]);
    const known = factsOf(row, launch);
    if (!current || current === known?.installed_version) return;
    if (known) {
      await mcpServerUpdatesRepository.save(serverUuid, {
        installed_version: current,
      });
    }
    // The vulnerabilities known, if any, were those of another version
    this.checkInBackground(server);
  }

  /**
   * A server changed while its configuration did not: a hosted server was
   * updated by its operator, or a package without a pinned version was.
   */
  readonly observe: SnapshotListener = async (params, previous, current) => {
    await this.noticeInstalledVersion(params.uuid);
    if (!previous) return;
    const from = previous.server_info?.version ?? null;
    const to = current.serverInfo?.version ?? null;
    const toolDiff = capDiff(diffTools(previous.tools, current.tools));
    if (from === to && isEmptyDiff(toolDiff)) return;

    // Some servers put changing data in their descriptions: once a day says
    // enough
    const [last] = await mcpServerUpdatesRepository.listEvents(params.uuid, 1);
    if (
      last?.kind === "changed_upstream" &&
      last.to_version === to &&
      canonical(last.tool_diff) === canonical(toolDiff) &&
      Date.now() - last.created_at.getTime() < DAY_MS
    ) {
      return;
    }

    await mcpServerUpdatesRepository.addEvent({
      mcp_server_uuid: params.uuid,
      kind: "changed_upstream",
      from_version: from,
      to_version: to,
      tool_diff: toolDiff,
    });
    await activityLog.record({
      actor: SYSTEM,
      action: "mcp_server.version_changed",
      target: target(params),
      details: {
        from,
        to,
        toolsAdded: toolDiff.added.length,
        toolsRemoved: toolDiff.removed.length,
        toolsChanged: toolDiff.changed.length,
      },
    });
  };
}

export const mcpUpdates = new McpUpdateService();
