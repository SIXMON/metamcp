import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { PackageVersionSchema } from "@repo/zod-types";

import { processIsolation } from "../stdio-transport/process-isolation";
import type { PackageLaunch } from "./package-launch";

/**
 * The version npx last installed for a server that does not pin one. npx
 * keeps an installation per set of packages, in a folder named after them.
 *
 * It asks the registry at every start and installs a newer version when
 * there is one: such a server updates itself, whether MetaMCP is told or not.
 */
export async function npxInstalledVersion(
  launch: PackageLaunch,
  env: Record<string, string>,
): Promise<string | null> {
  if (!launch.npx) return null;
  const variable = (name: string) =>
    Object.entries(env).find(([key]) => key.toLowerCase() === name)?.[1];
  const home = variable("home") ?? process.env.HOME;
  const cache =
    variable("npm_config_cache") ?? (home && path.join(home, ".npm"));
  if (!cache) return null;

  const folder = createHash("sha512")
    .update(launch.spec)
    .digest("hex")
    .slice(0, 16);
  try {
    const manifest = JSON.parse(
      await fs.readFile(
        path.join(
          cache,
          "_npx",
          folder,
          "node_modules",
          ...launch.name.split("/"),
          "package.json",
        ),
        "utf8",
      ),
    ) as { version?: unknown };
    return typeof manifest.version === "string" ? manifest.version : null;
  } catch {
    // Never started here, or cleaned up
    return null;
  }
}

const PRINT_VERSION =
  "import importlib.metadata as m, sys; print(m.version(sys.argv[1]))";

/**
 * The version uvx runs for a server that does not pin one: what it has in its
 * cache, read without the network from the environment it would start.
 */
async function uvInstalledVersion(
  launch: PackageLaunch,
  command: string,
  env: Record<string, string>,
): Promise<string | null> {
  const program = path.basename(command);
  const prefix =
    program === "uvx" ? [] : program === "uv" ? ["tool", "run"] : undefined;
  if (!prefix) return null;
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
  // Python runs hooks of the installed package: same confinement as the server
  const confined = processIsolation.wrap(
    { command, args },
    { path: env.PATH, cwd: process.cwd() },
  );
  return new Promise((resolve) => {
    const options = { env, timeout: 20_000 };
    execFile(confined.command, confined.args, options, (error, stdout) => {
      const version = stdout.trim();
      resolve(
        !error && PackageVersionSchema.safeParse(version).success
          ? version
          : null,
      );
    });
  });
}

/** The version a server that pins none runs, null when it cannot be told. */
export function installedVersion(
  launch: PackageLaunch,
  command: string,
  env: Record<string, string>,
): Promise<string | null> {
  return launch.registry === "npm"
    ? npxInstalledVersion(launch, env)
    : uvInstalledVersion(launch, command, env);
}
