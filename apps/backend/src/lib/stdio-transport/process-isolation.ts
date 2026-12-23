import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { resolveExecutable } from "./resolve-executable";

/**
 * STDIO servers run third-party code as MetaMCP's own user, and Linux lets a
 * process read the environment (the credentials) and the memory of the others
 * of its user. Each server therefore starts in a Landlock domain of its own:
 * it can only look into the processes it started itself, and cannot open the
 * files that hold MetaMCP's secrets. No privilege is needed.
 *
 * MetaMCP's own processes are also hidden by the image (docker/hide-process.c),
 * which holds on kernels without Landlock.
 *
 * Linux only, through setpriv (util-linux 2.41). Disabled with
 * MCP_PROCESS_ISOLATION=false.
 */

const SETPRIV = "/usr/bin/setpriv";

/** Where Docker and Kubernetes mount secrets. */
const SECRET_DIRECTORIES = ["/run/secrets", "/var/run/secrets"];

/** Variables that give the path of a file holding one of MetaMCP's secrets. */
const SECRET_FILE_VARIABLE =
  /^(SECRETS_ENCRYPTION_KEY|(OPENBAO|VAULT)_.+|BOOTSTRAP_.+)_FILE$/;

export interface FileSystemView {
  /** Names in a directory; throws when it cannot be read. */
  list(directory: string): string[];
  /** The path without symbolic links; throws when it does not exist. */
  resolve(file: string): string;
}

const realFileSystem: FileSystemView = {
  list: (directory) => fs.readdirSync(directory),
  resolve: (file) => fs.realpathSync(file),
};

export function secretPaths(
  env: NodeJS.ProcessEnv,
  view: FileSystemView = realFileSystem,
): string[] {
  const files = Object.entries(env)
    .filter(([name, value]) => SECRET_FILE_VARIABLE.test(name) && value?.trim())
    .map(([, value]) => (value as string).trim());
  const existing = [...SECRET_DIRECTORIES, ...files].flatMap((file) => {
    try {
      return [view.resolve(file)];
    } catch {
      return [];
    }
  });
  return [...new Set(existing)].filter((file) => file !== "/");
}

/**
 * Landlock only grants: to leave files out, grant everything next to them,
 * from the root down to their directory.
 */
export function readablePaths(
  hidden: string[],
  view: FileSystemView = realFileSystem,
): string[] {
  const visit = (directory: string): string[] =>
    view.list(directory).flatMap((name) => {
      const entry = path.join(directory, name);
      if (hidden.includes(entry)) return [];
      const leadsToHidden = hidden.some((file) => file.startsWith(`${entry}/`));
      return leadsToHidden ? visit(entry) : [entry];
    });
  return hidden.length === 0 ? ["/"] : visit("/");
}

/** The options that put a program in a domain of its own. */
export function landlockOptions(readable: string[]): string[] {
  return [
    "--no-new-privs",
    // Moving files between directories is refused unless it is granted.
    // Creating block devices is never needed.
    "--landlock-access",
    "fs:refer,read-file,make-block",
    "--landlock-rule",
    "path-beneath:refer:/",
    ...readable.flatMap((file) => [
      "--landlock-rule",
      `path-beneath:read-file:${file}`,
    ]),
  ];
}

export interface Launch {
  command: string;
  args: string[];
}

export class ProcessIsolation {
  private available?: boolean;
  /** Why servers are not isolated although they should be. */
  failure?: string;

  constructor(
    private readonly options: {
      enabled: boolean;
      env: NodeJS.ProcessEnv;
      /** Runs setpriv with these arguments; throws when it fails. */
      run: (args: string[]) => void;
      view?: FileSystemView;
    },
  ) {}

  /** Whether servers can be isolated here; tried once. */
  isAvailable(): boolean {
    if (this.available === undefined) {
      this.available = this.options.enabled && this.try();
    }
    return this.available;
  }

  /** The launch that starts the same program in a domain of its own. */
  wrap(
    launch: Launch,
    context: { path: string | undefined; cwd: string },
  ): Launch {
    if (
      !this.isAvailable() ||
      // Left to spawn(), whose error names the missing command
      !resolveExecutable(launch.command, context.path, context.cwd)
    ) {
      return launch;
    }
    return {
      command: SETPRIV,
      args: [...this.domain(), "--", launch.command, ...launch.args],
    };
  }

  private domain(): string[] {
    const { env, view } = this.options;
    return landlockOptions(readablePaths(secretPaths(env, view), view));
  }

  private try(): boolean {
    try {
      this.options.run([...this.domain(), "--", "true"]);
      return true;
    } catch (error) {
      this.failure = String(
        (error as { stderr?: Buffer }).stderr?.toString().trim() || error,
      );
      return false;
    }
  }
}

export const processIsolation = new ProcessIsolation({
  enabled:
    process.platform === "linux" &&
    process.env.MCP_PROCESS_ISOLATION !== "false",
  env: process.env,
  run: (args) => {
    // Not MetaMCP's environment, which holds its secrets
    execFileSync(SETPRIV, args, { env: {}, stdio: "pipe", timeout: 10_000 });
  },
});

/**
 * Whether the other processes of this user are kept out of this one, which
 * holds MetaMCP's secrets. Unknown for root, who may read everything.
 */
export function isOwnProcessHidden(): boolean | undefined {
  if (process.platform !== "linux" || process.getuid?.() === 0) {
    return undefined;
  }
  try {
    fs.accessSync("/proc/self/environ", fs.constants.R_OK);
    return false;
  } catch {
    return true;
  }
}

/** Tells the operator, at startup, what protects MetaMCP from its servers. */
export function reportProcessIsolation(): void {
  if (processIsolation.isAvailable()) {
    console.log("STDIO servers are isolated from each other (Landlock)");
  } else if (processIsolation.failure) {
    console.warn(
      `⚠️ STDIO servers are not isolated from each other: this needs Linux 5.19 or later with Landlock, and setpriv from util-linux 2.41 (${processIsolation.failure})`,
    );
  }
  if (isOwnProcessHidden() === false && process.env.NODE_ENV === "production") {
    console.warn(
      "⚠️ STDIO servers can read MetaMCP's environment (encryption key, database password) unless they are isolated. The Docker image prevents it: keep its docker-entrypoint.sh.",
    );
  }
}
