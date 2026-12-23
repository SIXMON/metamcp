import { createHash } from "node:crypto";
import path from "node:path";

import { PackageVersionSchema } from "@repo/zod-types";

import { processIsolation } from "../stdio-transport/process-isolation";
import { runIsolated } from "../stdio-transport/run-isolated";
import { repositoryOf } from "./git-source";
import type { PackageLaunch } from "./package-launch";
import { isCommit } from "./versions";

/** A server, as its installation is found: whose it is, and its variables. */
interface Installation {
  launch: PackageLaunch;
  owner: string;
  env: Record<string, string>;
}

const variable = (env: Record<string, string>, name: string) =>
  Object.entries(env).find(([key]) => key.toLowerCase() === name)?.[1];

const TIMEOUT_MS = 20_000;

/**
 * Reads files a server can change with the access of the server, not that of
 * MetaMCP: they could be links to something else.
 */
const readWith = (
  command: string,
  args: string[],
  { owner, env }: Installation,
): Promise<string> =>
  runIsolated(
    {
      command,
      args,
      env: {
        PATH: "/usr/local/bin:/usr/bin:/bin",
        ...(env.HOME && { HOME: env.HOME }),
      },
      cwd: "/",
    },
    owner,
    TIMEOUT_MS,
  );

/**
 * A file of the installation npx made for a server that does not pin a
 * version. npx keeps one per set of packages, in a folder named after them.
 *
 * It asks the registry at every start and installs a newer version when
 * there is one: such a server updates itself, whether MetaMCP is told or not.
 */
async function readNpxFile(
  installation: Installation,
  ...file: string[]
): Promise<unknown> {
  const { launch, env } = installation;
  const home = variable(env, "home") ?? process.env.HOME;
  const cache =
    variable(env, "npm_config_cache") ?? (home && path.join(home, ".npm"));
  if (!launch.npx || !cache) return null;

  const folder = createHash("sha512")
    .update(launch.spec)
    .digest("hex")
    .slice(0, 16);
  const found = path.join(cache, "_npx", folder, "node_modules", ...file);
  return JSON.parse(
    await readWith("/usr/bin/head", ["-c", "5000000", found], installation),
  );
}

async function npxInstalledVersion(
  installation: Installation,
): Promise<string | null> {
  const manifest = (await readNpxFile(
    installation,
    ...installation.launch.name.split("/"),
    "package.json",
  )) as { version?: unknown } | null;
  return typeof manifest?.version === "string" ? manifest.version : null;
}

/** The commit npx installed, which only its lockfile tells. */
async function npxInstalledCommit(
  installation: Installation,
): Promise<string | null> {
  const lockfile = (await readNpxFile(installation, ".package-lock.json")) as {
    packages?: Record<string, { resolved?: unknown }>;
  } | null;
  for (const { resolved } of Object.values(lockfile?.packages ?? {})) {
    if (typeof resolved !== "string") continue;
    const [address, commit = ""] = resolved.replace(/^git\+/, "").split("#", 2);
    if (
      isCommit(commit) &&
      repositoryOf(address) === installation.launch.git?.repository
    ) {
      return commit;
    }
  }
  return null;
}

const PRINT_VERSION =
  "import importlib.metadata as m, sys; print(m.version(sys.argv[1]))";

/**
 * The version uvx runs for a server that does not pin one: what it has in its
 * cache, read without the network from the environment it would start.
 */
async function uvInstalledVersion(
  { launch, owner, env }: Installation,
  command: string,
): Promise<string | null> {
  const prefix = path.basename(command) === "uvx" ? [] : ["tool", "run"];
  const args = [
    ...prefix,
    "--offline",
    "--quiet",
    `--from=${launch.spec}`,
    "python",
    "-c",
    PRINT_VERSION,
    launch.name,
  ];
  // Python runs hooks of the installed package
  const output = await runIsolated({ command, args, env }, owner, TIMEOUT_MS);
  const version = output.trim();
  return PackageVersionSchema.safeParse(version).success ? version : null;
}

/** Where the packages in the cache of uv come from, last installed first. */
const PRINT_ORIGINS = `
ls -t "$1"/archive-v*/*/lib/python*/site-packages/*.dist-info/direct_url.json 2>/dev/null |
  head -n 200 |
  while IFS= read -r file; do
    if [ -f "$file" ]; then head -c 4096 "$file" | tr '\\n' ' '; echo; fi
  done
`;

/**
 * The commit uvx installed last from the repository and branch of a server.
 * uvx asks the repository at every start, so it cannot tell by itself without
 * moving to a newer one.
 */
async function uvInstalledCommit(
  installation: Installation,
): Promise<string | null> {
  const { env } = installation;
  const source = installation.launch.git;
  const home = env.HOME ?? process.env.HOME;
  const cache =
    env.UV_CACHE_DIR ??
    path.join(env.XDG_CACHE_HOME ?? path.join(home ?? "/", ".cache"), "uv");
  const origins = await readWith(
    "/bin/sh",
    ["-c", PRINT_ORIGINS, "sh", cache],
    installation,
  );
  for (const line of origins.split("\n")) {
    if (!line.trim()) continue;
    try {
      const { url, vcs_info: vcs } = JSON.parse(line);
      if (
        isCommit(String(vcs?.commit_id)) &&
        repositoryOf(String(url)) === source?.repository &&
        (vcs.requested_revision ?? null) === source?.ref
      ) {
        return vcs.commit_id;
      }
    } catch {
      // Not written by uv
    }
  }
  return null;
}

/** The version a server that pins none runs, null when it cannot be told. */
export async function installedVersion(
  launch: PackageLaunch,
  server: { uuid: string; command: string | null },
  env: Record<string, string>,
): Promise<string | null> {
  const owner = server.uuid;
  const command = server.command ?? "";
  const program = path.basename(command);
  try {
    const installation = {
      launch,
      owner,
      env: processIsolation.environmentOf(env, owner),
    };
    if (program === "uvx" || program === "uv") {
      return await (launch.git
        ? uvInstalledCommit(installation)
        : uvInstalledVersion(installation, command));
    }
    if (!launch.npx) return null;
    return await (launch.git
      ? npxInstalledCommit(installation)
      : npxInstalledVersion(installation));
  } catch {
    // Never started here, or cleaned up
    return null;
  }
}
