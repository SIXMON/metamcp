import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import logger from "@/utils/logger";

import { processIsolation } from "./process-isolation";
import type { StdioServerParameters } from "./process-managed-transport";
import { resolveExecutable } from "./resolve-executable";

/**
 * npx and uvx stay alive next to the server they start: npm exec holds
 * 80-120 MB and uv 60-75 MB per connection, and each start pays for their
 * package resolution (1-10 s). Once a server started through one of them,
 * the program they ran is read from /proc; later connections start that
 * program directly, with the same arguments, environment and working
 * directory. A start through the launcher every `ttlMs` picks up package
 * updates.
 *
 * Linux only (/proc). Disabled with MCP_LAUNCHER_BYPASS=false.
 */

const LAUNCHERS = new Set(["npx", "uvx"]);
const SHELLS = new Set(["sh", "bash", "dash"]);

export interface DirectLaunch {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  recordedAt: number;
}

export interface LauncherBypassOptions {
  enabled: boolean;
  procRoot: string;
  ttlMs: number;
  /**
   * Runs a program as the user of a server, the only one who may look into its
   * processes; undefined when MetaMCP is that user.
   */
  runAs?: (
    owner: string,
    command: string,
    args: string[],
  ) => string | undefined;
}

export function isLauncherCommand(command: string): boolean {
  return LAUNCHERS.has(path.basename(command));
}

/**
 * Identifies a launch: the same owner, command, arguments, environment and
 * cwd.
 */
function launchKey(params: StdioServerParameters): string {
  const env = Object.entries(params.env ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return createHash("sha256")
    .update(
      JSON.stringify([
        params.owner,
        params.command,
        params.args ?? [],
        env,
        params.cwd,
      ]),
    )
    .digest("hex");
}

/** A NUL-separated /proc list (cmdline, environ); empty items are kept. */
function parseNulList(content: string): string[] {
  const items = content.split("\0");
  if (items[items.length - 1] === "") {
    items.pop();
  }
  return items;
}

export class LauncherBypass {
  private readonly records = new Map<string, DirectLaunch>();

  constructor(private readonly options: LauncherBypassOptions) {}

  /**
   * The program to start instead of `params` when it goes through a launcher
   * that already ran it recently and the program is still installed.
   */
  directLaunchFor(
    params: StdioServerParameters,
  ): StdioServerParameters | undefined {
    if (!this.options.enabled || !isLauncherCommand(params.command)) {
      return undefined;
    }
    const key = launchKey(params);
    const record = this.records.get(key);
    if (!record) {
      return undefined;
    }
    if (
      Date.now() - record.recordedAt > this.options.ttlMs ||
      !this.stillInstalled(record, params.args ?? [])
    ) {
      this.records.delete(key);
      return undefined;
    }
    return {
      ...params,
      command: record.command,
      args: record.args,
      env: record.env,
      cwd: record.cwd,
    };
  }

  /** Drops what was recorded for `params` (it did not start as recorded). */
  forget(params: StdioServerParameters): void {
    this.records.delete(launchKey(params));
  }

  /**
   * Records the program a launcher started, once the server answered: the
   * launcher's process `launcherPid` must have started it with the pipes
   * MetaMCP gave the launcher, so that starting it directly is equivalent.
   */
  record(params: StdioServerParameters, launcherPid: number | null): void {
    if (
      !this.options.enabled ||
      !launcherPid ||
      !isLauncherCommand(params.command)
    ) {
      return;
    }

    try {
      const { owner } = params;
      const serverPid = this.findServerProcess(launcherPid, owner);
      if (!serverPid) {
        logger.debug(
          `Launcher bypass: no server process found under ${params.command} (PID ${launcherPid})`,
        );
        return;
      }

      const argv = this.commandLine(serverPid);
      const links = this.links(serverPid, owner);
      const cwd = links.get("cwd");
      const program = links.get("exe");
      if (!cwd || !program) return;
      const env: Record<string, string> = {};
      for (const entry of this.environment(serverPid, owner)) {
        const separator = entry.indexOf("=");
        if (separator > 0) {
          env[entry.slice(0, separator)] = entry.slice(separator + 1);
        }
      }

      // A program can rewrite its command line (process.title): replay it
      // only when it still names the executable that runs.
      const executable = argv[0]
        ? resolveExecutable(argv[0], env.PATH, cwd)
        : undefined;
      if (
        !executable ||
        fs.realpathSync(executable) !== fs.realpathSync(program)
      ) {
        logger.debug(
          `Launcher bypass: the command line of PID ${serverPid} does not name its executable`,
        );
        return;
      }

      this.records.set(launchKey(params), {
        command: argv[0],
        args: argv.slice(1),
        env,
        cwd,
        recordedAt: Date.now(),
      });
      logger.info(
        `Launcher bypass: next starts of "${params.command} ${(params.args ?? []).join(" ")}" run ${argv[0]} directly`,
      );
    } catch (error) {
      logger.debug("Launcher bypass: could not record the launch:", error);
    }
  }

  private findServerProcess(
    launcherPid: number,
    owner: string,
  ): number | undefined {
    const links = this.links(launcherPid, owner);
    const stdin = links.get("fd/0");
    const stdout = links.get("fd/1");
    if (!stdin || !stdout) {
      return undefined;
    }

    // launcher -> [sh -c ...] -> server
    let pid = launcherPid;
    for (let depth = 0; depth < 4; depth++) {
      const children = this.childrenOf(pid);
      if (children.length !== 1) {
        return undefined;
      }
      pid = children[0];
      const argv = this.commandLine(pid);
      const isShell =
        argv.length >= 2 &&
        SHELLS.has(path.basename(argv[0])) &&
        argv[1] === "-c";
      if (!isShell) {
        // It must talk over MetaMCP's pipes, not through the launcher. The
        // Python SDK moves them to other descriptors when it starts.
        const open = new Set(this.links(pid, owner).values());
        return open.has(stdin) && open.has(stdout) ? pid : undefined;
      }
    }
    return undefined;
  }

  private childrenOf(parentPid: number): number[] {
    const children: number[] = [];
    for (const entry of fs.readdirSync(this.options.procRoot)) {
      if (!/^\d+$/.test(entry)) continue;
      try {
        // "pid (comm) state ppid ...": comm may contain spaces and parentheses
        const stat = fs.readFileSync(
          path.join(this.options.procRoot, entry, "stat"),
          "utf8",
        );
        const ppid = Number(
          stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1],
        );
        if (ppid === parentPid) {
          children.push(Number(entry));
        }
      } catch {
        // The process exited meanwhile
      }
    }
    return children;
  }

  private commandLine(pid: number): string[] {
    const file = path.join(this.options.procRoot, String(pid), "cmdline");
    return parseNulList(fs.readFileSync(file, "utf8"));
  }

  private environment(pid: number, owner: string): string[] {
    const file = path.join(this.options.procRoot, String(pid), "environ");
    return parseNulList(
      this.options.runAs?.(owner, "cat", [file]) ??
        fs.readFileSync(file, "utf8"),
    );
  }

  /** What "cwd", "exe" and "fd/<number>" of a process refer to. */
  private links(pid: number, owner: string): Map<string, string> {
    const root = path.join(this.options.procRoot, String(pid));
    const found = this.options.runAs?.(owner, "find", [
      ...[`${root}/cwd`, `${root}/exe`, `${root}/fd`],
      ...["-maxdepth", "1", "-type", "l", "-printf", "%p\\0%l\\0"],
    ]);
    const links = new Map<string, string>();
    if (found !== undefined) {
      const items = parseNulList(found);
      for (let index = 0; index + 1 < items.length; index += 2) {
        links.set(path.relative(root, items[index]), items[index + 1]);
      }
      return links;
    }
    const descriptors = fs.readdirSync(path.join(root, "fd"));
    for (const name of ["cwd", "exe", ...descriptors.map((fd) => `fd/${fd}`)]) {
      try {
        links.set(name, fs.readlinkSync(path.join(root, name)));
      } catch {
        // Closed meanwhile
      }
    }
    return links;
  }

  /**
   * The program and the files the launcher added to its command line (the
   * package's entry point) are still there: a cache clean-up removes them.
   */
  private stillInstalled(
    record: DirectLaunch,
    configuredArgs: string[],
  ): boolean {
    if (!resolveExecutable(record.command, record.env.PATH, record.cwd)) {
      return false;
    }
    return record.args
      .filter((arg) => path.isAbsolute(arg) && !configuredArgs.includes(arg))
      .every((arg) => {
        try {
          // Not existsSync: access(2) ignores the capability that lets
          // MetaMCP look into the folders of the users of servers
          return Boolean(fs.statSync(arg));
        } catch {
          return false;
        }
      });
  }
}

export const launcherBypass = new LauncherBypass({
  enabled:
    process.platform === "linux" &&
    process.env.MCP_LAUNCHER_BYPASS !== "false" &&
    fs.existsSync("/proc/self"),
  procRoot: "/proc",
  ttlMs: 24 * 60 * 60 * 1000,
  runAs: (...program) => processIsolation.runAs(...program),
});
