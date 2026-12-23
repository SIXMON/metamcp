import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { resolveExecutable } from "./resolve-executable";
import { FIRST_SERVER_USER, SERVER_HOMES, ServerUsers } from "./server-users";

/**
 * STDIO servers run third-party code as MetaMCP's own user, and Linux lets a
 * process read the environment (the credentials) and the memory of the others
 * of its user. Two ways to keep servers apart:
 *
 * - Landlock: each server starts in a domain of its own. It can only look into
 *   the processes it started itself, and cannot open the files that hold
 *   MetaMCP's secrets. No privilege is needed.
 * - Users: each server runs as a Linux user of its own. For kernels without
 *   Landlock, when the container is started as root: docker-entrypoint.sh then
 *   gives the backend the few capabilities this takes, and says so with
 *   METAMCP_SERVER_USERS. These capabilities pass on to every program the
 *   backend starts, so nothing may start other than through wrap() or runAs().
 *
 * MetaMCP's own processes are also hidden by the image (docker/hide-process.c),
 * which holds on every kernel.
 *
 * Linux only, through setpriv (util-linux 2.41). Disabled with
 * MCP_PROCESS_ISOLATION=false.
 */

const SETPRIV = "/usr/bin/setpriv";
const ENV = "/usr/bin/env";

/**
 * Variables that make the C library load or run something. In the environment
 * of setpriv they would act before the server is confined.
 */
const LOADER_VARIABLE =
  /^(LD_.*|MALLOC_.*|GLIBC_TUNABLES|GCONV_PATH|GETCONF_DIR|LOCPATH|NLSPATH)$/;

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

/** The options that make a program run as the user of a server, and no more. */
export function userOptions(uid: number): string[] {
  return [
    `--reuid=${uid}`,
    `--regid=${uid}`,
    // Those the operator gave the container (group_add)
    "--keep-groups",
    "--no-new-privs",
    "--inh-caps=-all",
    "--ambient-caps=-all",
  ];
}

export interface Launch {
  command: string;
  args: string[];
  env: Record<string, string>;
  /** MetaMCP's own, or the folder of the server when it has one, by default. */
  cwd?: string;
}

/** `launch` through setpriv, which sees none of what could make it misbehave. */
function through(options: string[], launch: Launch): Launch {
  const entries = Object.entries(launch.env);
  const loader = entries.filter(([name]) => LOADER_VARIABLE.test(name));
  return {
    ...launch,
    command: SETPRIV,
    args: [
      ...options,
      "--",
      ...(loader.length > 0
        ? [ENV, ...loader.map(([name, value]) => `${name}=${value}`)]
        : []),
      launch.command,
      ...launch.args,
    ],
    env: Object.fromEntries(
      entries.filter(([name]) => !LOADER_VARIABLE.test(name)),
    ),
  };
}

export type IsolationMethod = "landlock" | "users";

export class ProcessIsolation {
  private tried?: { method?: IsolationMethod };
  /** Why servers are not isolated although they should be. */
  failure?: string;

  constructor(
    private readonly options: {
      enabled: boolean;
      env: NodeJS.ProcessEnv;
      /** Runs setpriv with these arguments; throws when it fails. */
      run: (args: string[]) => string;
      view?: FileSystemView;
      /** Set when the backend was started to give each server a user. */
      users?: ServerUsers;
    },
  ) {}

  /** How servers are isolated here; tried once. */
  get method(): IsolationMethod | undefined {
    this.tried ??= { method: this.try() };
    return this.tried.method;
  }

  /**
   * The launch that starts the same program isolated from those of the other
   * owners: one per stored server.
   */
  wrap(launch: Launch, owner: string): Launch {
    const { method } = this;
    if (this.options.users) {
      // Unconfined, the program would receive the capabilities of the backend
      if (method !== "users") throw new Error(this.failure);
      const { uid, home } = this.options.users.userOf(owner);
      const env = this.environmentOf(launch.env, owner);
      const cwd = launch.cwd ?? home;
      if (!resolveExecutable(launch.command, env.PATH, cwd)) {
        throw Object.assign(new Error(`spawn ${launch.command} ENOENT`), {
          code: "ENOENT",
        });
      }
      return through(userOptions(uid), { ...launch, env, cwd });
    }
    if (
      method !== "landlock" ||
      // Left to spawn(), whose error names the missing command
      !resolveExecutable(
        launch.command,
        launch.env.PATH,
        launch.cwd ?? process.cwd(),
      )
    ) {
      return launch;
    }
    return through(this.domain(), launch);
  }

  /** The variables a server starts with: its home is that of its user. */
  environmentOf(
    env: Record<string, string>,
    owner: string,
  ): Record<string, string> {
    const { users, env: own } = this.options;
    if (!users || (env.HOME !== undefined && env.HOME !== own.HOME)) return env;
    return { ...env, HOME: users.userOf(owner).home };
  }

  /**
   * Runs a program as the user of `owner` and returns what it prints: only
   * this user may look into its processes. Undefined when MetaMCP runs the
   * servers as its own user, and can look by itself.
   */
  runAs(owner: string, command: string, args: string[]): string | undefined {
    if (this.method !== "users" || !this.options.users) return undefined;
    const { uid } = this.options.users.userOf(owner);
    return this.options.run([...userOptions(uid), "--", command, ...args]);
  }

  /** A mounted secret that the servers can read, although each has its user. */
  readableSecret(): string | undefined {
    if (this.method !== "users") return undefined;
    const { env, view } = this.options;
    const files = secretPaths(env, view);
    if (files.length === 0) return undefined;
    const print = 'find "$@" -type f -readable -print -quit 2>/dev/null; true';
    const found = this.options.run([
      ...userOptions(FIRST_SERVER_USER),
      ...["--", "/bin/sh", "-c", print, "sh", ...files],
    ]);
    return found.trim() || undefined;
  }

  private domain(): string[] {
    const { env, view } = this.options;
    return landlockOptions(readablePaths(secretPaths(env, view), view));
  }

  private try(): IsolationMethod | undefined {
    if (!this.options.enabled) return undefined;
    const method = this.options.users ? "users" : "landlock";
    try {
      this.options.run([
        ...(method === "users"
          ? userOptions(FIRST_SERVER_USER)
          : this.domain()),
        "--",
        "true",
      ]);
      return method;
    } catch (error) {
      this.failure = String(
        (error as { stderr?: Buffer }).stderr?.toString().trim() || error,
      );
      return undefined;
    }
  }
}

const usesServerUsers =
  process.platform === "linux" && process.env.METAMCP_SERVER_USERS === "true";

const serverUsers = usesServerUsers
  ? new ServerUsers({ directory: SERVER_HOMES })
  : undefined;

// Not MetaMCP's environment, which holds its secrets
const SETPRIV_OPTIONS = {
  env: { PATH: "/usr/local/bin:/usr/bin:/bin" },
  cwd: "/",
};

export const processIsolation = new ProcessIsolation({
  enabled:
    process.platform === "linux" &&
    (usesServerUsers || process.env.MCP_PROCESS_ISOLATION !== "false"),
  env: process.env,
  run: (args) =>
    execFileSync(SETPRIV, args, {
      ...SETPRIV_OPTIONS,
      stdio: "pipe",
      timeout: 10_000,
      encoding: "utf8",
    }),
  users: serverUsers,
});

/** Stops what is left of the servers that were deleted, and their files. */
export async function forgetDeletedServers(
  serverUuids: string[],
): Promise<void> {
  if (processIsolation.method !== "users") return;
  // As the user itself: it can neither reach nor delete anything else
  const clear = 'kill -KILL -1 2>/dev/null; find "$1" -mindepth 1 -delete';
  await serverUsers?.retain(new Set(serverUuids), async ({ uid, home }) => {
    await promisify(execFile)(
      SETPRIV,
      [...userOptions(uid), "--", "/bin/sh", "-c", clear, "sh", home],
      { ...SETPRIV_OPTIONS, timeout: 120_000 },
    );
  });
}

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

/**
 * Tells the operator, at startup, what protects MetaMCP from its servers.
 * Throws when MetaMCP holds capabilities it could not keep from them.
 */
export function reportProcessIsolation(): void {
  const { method, failure } = processIsolation;
  if (method === "landlock") {
    console.log("STDIO servers are isolated from each other (Landlock)");
  } else if (method === "users") {
    console.log(
      "STDIO servers are isolated from each other (one Linux user per server)",
    );
    const secret = processIsolation.readableSecret();
    if (secret) {
      console.warn(
        `⚠️ STDIO servers can read ${secret}. Make it readable by user 1001 only, or give its content in an environment variable.`,
      );
    }
  } else if (usesServerUsers) {
    throw new Error(
      `STDIO servers cannot have a user of their own (${failure}). METAMCP_SERVER_USERS is set by docker-entrypoint.sh: do not set it yourself.`,
    );
  } else if (failure) {
    console.warn(
      `⚠️ STDIO servers are not isolated from each other: this needs Linux 5.19 or later with Landlock, and setpriv from util-linux 2.41 (${failure}). With the Docker image, starting the container as root (\`user: root\`) isolates them on this kernel: each server then runs as its own user.`,
    );
  }
  if (isOwnProcessHidden() === false && process.env.NODE_ENV === "production") {
    console.warn(
      "⚠️ STDIO servers can read MetaMCP's environment (encryption key, database password) unless they are isolated. The Docker image prevents it: keep its docker-entrypoint.sh.",
    );
  }
}
