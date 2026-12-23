import path from "node:path";

import type {
  PackageRegistry,
  UntrackedReason,
  VersionPin,
} from "@repo/zod-types";
import semver from "semver";

import { type GitSource, parseGitSpec } from "./git-source";

/**
 * Which package a STDIO server runs, read from its command and arguments:
 * npx, npm exec, pnpm dlx, yarn dlx and bunx for npm; uvx, uv tool run and
 * pipx run for PyPI. All of them also install from git repositories.
 *
 * Reading is conservative. An option MetaMCP does not know could take the
 * next argument as its value, which would then be mistaken for the package:
 * the server is reported as not tracked instead.
 */

export interface PackageLaunch {
  tracked: true;
  registry: PackageRegistry;
  /** For git, the repository, and the branch when it is not the default one. */
  name: string;
  pin: VersionPin;
  /** The pinned version, null unless `pin` is "exact". */
  version: string | null;
  /** What selects the version: "1.2.3", "latest", "dev"; "" for nothing. */
  selector: string;
  /** Whether it is started by npx, whose installations can be inspected. */
  npx: boolean;
  /** The package argument as npx names it, to find its installation. */
  spec: string;
  /** Set when `registry` is "git". */
  git?: GitSource & { repository: string };
  /** The arguments with the package pinned to `version`. */
  withVersion(version: string): string[];
}

export interface UntrackedLaunch {
  tracked: false;
  reason: UntrackedReason;
}

export type ServerLaunch = PackageLaunch | UntrackedLaunch;

const untracked = (reason: UntrackedReason): UntrackedLaunch => ({
  tracked: false,
  reason,
});

interface LauncherSyntax {
  registry: PackageRegistry;
  /** Options without a value. */
  flags: ReadonlySet<string>;
  /** Options whose value is the next argument (or follows "="). */
  valued: ReadonlySet<string>;
  /** Options naming the package, instead of the first positional argument. */
  packageOptions: ReadonlySet<string>;
  /** Options that select another registry. */
  registryOptions: ReadonlySet<string>;
  /** Options that make the launch something else than running a package. */
  unsupported: ReadonlySet<string>;
}

const set = (...items: string[]): ReadonlySet<string> => new Set(items);

const NPM: LauncherSyntax = {
  registry: "npm",
  flags: set(
    "-y",
    "--yes",
    "-q",
    "--quiet",
    "-s",
    "--silent",
    "--prefer-online",
    "--prefer-offline",
    "--offline",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--no-update-notifier",
    "--no-progress",
    "--bun",
    "--verbose",
  ),
  valued: set("--loglevel", "--cache", "--prefix", "--node-options"),
  packageOptions: set("-p", "--package"),
  registryOptions: set("--registry", "--userconfig", "--globalconfig"),
  unsupported: set("-c", "--call", "-w", "--workspace", "--workspaces"),
};

const UV: LauncherSyntax = {
  registry: "pypi",
  flags: set(
    "-q",
    "--quiet",
    "-v",
    "--verbose",
    "-n",
    "--no-cache",
    "-U",
    "--upgrade",
    "--refresh",
    "--reinstall",
    "--isolated",
    "--offline",
    "--no-progress",
    "--no-config",
    "--no-env-file",
    "--no-build",
    "--native-tls",
    "--managed-python",
    "--no-managed-python",
    "--no-python-downloads",
    "--compile-bytecode",
    "--no-sources",
    "--strict",
  ),
  valued: set(
    "--with",
    "-p",
    "--python",
    "--cache-dir",
    "--prerelease",
    "--resolution",
    "--python-preference",
    "--python-platform",
    "--env-file",
    "--exclude-newer",
    "--link-mode",
    "--color",
    "--refresh-package",
    "--upgrade-package",
    "-P",
    "--allow-insecure-host",
    // Where the server works: uvx reads no settings from these folders
    "--directory",
    "--project",
  ),
  packageOptions: set("--from"),
  registryOptions: set(
    "-i",
    "--index-url",
    "--extra-index-url",
    "--index",
    "--default-index",
    "-f",
    "--find-links",
    "--no-index",
    "--index-strategy",
    "--config-file",
  ),
  unsupported: set(
    "--with-editable",
    "--with-requirements",
    "-c",
    "--constraints",
    "--overrides",
  ),
};

const PIPX: LauncherSyntax = {
  registry: "pypi",
  flags: set(
    "-q",
    "--quiet",
    "-v",
    "--verbose",
    "--no-cache",
    "--system-site-packages",
    "--fetch-missing-python",
  ),
  valued: set("--python", "--backend"),
  packageOptions: set("--spec"),
  registryOptions: set("-i", "--index-url", "--pip-args"),
  unsupported: set("--path", "--pypackages", "--with"),
};

/** The launcher a command is, and where its own arguments start. */
function launcherOf(
  command: string,
  args: string[],
): { syntax: LauncherSyntax; start: number; npx: boolean } | undefined {
  const program = path
    .basename(command.trim().replaceAll("\\", "/"))
    .replace(/\.(cmd|exe|ps1)$/i, "");
  const [first, second] = args;
  switch (program) {
    case "npx":
      return { syntax: NPM, start: 0, npx: true };
    case "pnpx":
    case "bunx":
      return { syntax: NPM, start: 0, npx: false };
    case "npm":
      return first === "exec" || first === "x"
        ? { syntax: NPM, start: 1, npx: true }
        : undefined;
    case "bun":
      return first === "x" ? { syntax: NPM, start: 1, npx: false } : undefined;
    case "pnpm":
    case "yarn":
      return first === "dlx"
        ? { syntax: NPM, start: 1, npx: false }
        : undefined;
    case "uvx":
      return { syntax: UV, start: 0, npx: false };
    case "uv":
      return first === "tool" && second === "run"
        ? { syntax: UV, start: 2, npx: false }
        : undefined;
    case "pipx":
      return first === "run"
        ? { syntax: PIPX, start: 1, npx: false }
        : undefined;
    default:
      return undefined;
  }
}

interface PackageArgument {
  index: number;
  /** What precedes the package in the argument: "--package=" or nothing. */
  prefix: string;
  spec: string;
}

/** The argument that names the package. */
function findPackageArgument(
  args: string[],
  start: number,
  syntax: LauncherSyntax,
): PackageArgument | UntrackedReason {
  const named: PackageArgument[] = [];
  let positional: PackageArgument | undefined;

  for (let index = start; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--") {
      if (index + 1 < args.length) {
        positional = { index: index + 1, prefix: "", spec: args[index + 1] };
      }
      break;
    }
    if (!arg.startsWith("-")) {
      positional = { index, prefix: "", spec: arg };
      break;
    }

    const equals = arg.indexOf("=");
    const option = equals === -1 ? arg : arg.slice(0, equals);
    if (syntax.registryOptions.has(option) || option.endsWith(":registry")) {
      return "custom_registry";
    }
    if (syntax.packageOptions.has(option)) {
      if (equals === -1) {
        index++;
        if (index >= args.length) return "command";
        named.push({ index, prefix: "", spec: args[index] });
      } else {
        named.push({
          index,
          prefix: arg.slice(0, equals + 1),
          spec: arg.slice(equals + 1),
        });
      }
      continue;
    }
    if (syntax.flags.has(arg)) continue;
    if (syntax.valued.has(option)) {
      if (equals === -1) index++;
      continue;
    }
    return "command";
  }

  // Several packages: none of them is "the" version of the server
  if (named.length > 1) return "command";
  return named[0] ?? positional ?? "command";
}

const NPM_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i;

type ParsedSpec = Pick<
  PackageLaunch,
  "name" | "pin" | "version" | "selector"
> & {
  /** The spec with another version. */
  at(version: string): string;
};

function parseNpmSpec(spec: string): ParsedSpec | undefined {
  const separator = spec.indexOf("@", 1);
  const name = separator === -1 ? spec : spec.slice(0, separator);
  const selector = separator === -1 ? "" : spec.slice(separator + 1);
  // Folders, archives, URLs, aliases
  if (!NPM_NAME.test(name) || /[/:]/.test(selector)) return undefined;

  const version = semver.valid(selector);
  return {
    name,
    selector,
    version,
    pin: version
      ? "exact"
      : selector === ""
        ? "none"
        : semver.validRange(selector) === null
          ? "tag"
          : "range",
    at: (next) => `${name}@${next}`,
  };
}

const PYPI_SPEC =
  /^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(\s*\[[A-Za-z0-9._,\s-]*\])?\s*(.*)$/;

/** One condition of a range. */
const CLAUSE = /^[<>=!~]={0,2}\s*[0-9][^\s;@]*$/;

function parsePypiSpec(spec: string): ParsedSpec | undefined {
  const match = PYPI_SPEC.exec(spec.trim());
  if (!match) return undefined;
  const [, name, extras = "", rest] = match;
  const base = name + extras;

  if (rest === "") {
    return {
      name,
      selector: "",
      version: null,
      pin: "none",
      at: (next) => `${base}==${next}`,
    };
  }
  // uvx also reads "package@1.2.3" and "package@latest"
  const at = /^@([^\s/:]+)$/.exec(rest);
  if (at) {
    const latest = at[1] === "latest";
    return {
      name,
      selector: at[1],
      version: latest ? null : at[1],
      pin: latest ? "tag" : "exact",
      at: (next) => `${base}@${next}`,
    };
  }
  const exact = /^===?\s*([^\s,;*]+)$/.exec(rest);
  if (exact) {
    return {
      name,
      selector: exact[1],
      version: exact[1],
      pin: "exact",
      at: (next) => `${base}==${next}`,
    };
  }
  // ">=1.2,<2", "~=1.4", "==1.*"
  const clauses = rest
    .split(",")
    .map((clause) => clause.trim())
    .filter(Boolean);
  if (clauses.length > 0 && clauses.every((clause) => CLAUSE.test(clause))) {
    return {
      name,
      selector: rest,
      version: null,
      pin: "range",
      at: (next) => `${base}==${next}`,
    };
  }
  // "name @ https://...", environment markers...
  return undefined;
}

/** Variables that make the launcher use another registry. */
const REGISTRY_VARIABLES =
  /^(npm_config_(.*registry|userconfig|globalconfig)|(uv|pip)_(default_|extra_)?index(_url|_strategy)?|(uv|pip)_find_links|(uv|pip)_no_index|(uv|pip)_config_file)$/i;

export function parseServerLaunch(server: {
  type: string;
  command: string | null;
  args: string[] | null;
  env?: Record<string, string> | null;
}): ServerLaunch {
  if (server.type !== "STDIO") return untracked("remote");
  const command = server.command ?? "";
  const args = server.args ?? [];

  if (/^(docker|podman|nerdctl)(\.exe)?$/i.test(path.basename(command))) {
    return untracked("container");
  }
  const launcher = launcherOf(command, args);
  if (!launcher) return untracked("command");

  const found = findPackageArgument(args, launcher.start, launcher.syntax);
  if (typeof found === "string") return untracked(found);
  const launch = {
    tracked: true,
    npx: launcher.npx,
    spec: found.spec,
  } as const;
  const withSpec = (spec: string) =>
    args.map((arg, index) =>
      index === found.index ? found.prefix + spec : arg,
    );

  const git = parseGitSpec(found.spec, launcher.syntax.registry);
  if (git) {
    const { remote, ref, repository, pin, at } = git;
    return {
      ...launch,
      registry: "git",
      name: pin === "tag" ? `${repository}@${ref}` : repository,
      pin,
      version: pin === "exact" ? ref : null,
      selector: ref ?? "",
      git: { remote, ref, repository },
      withVersion: (version) => withSpec(at(version)),
    };
  }
  if (
    Object.keys(server.env ?? {}).some((key) => REGISTRY_VARIABLES.test(key))
  ) {
    return untracked("custom_registry");
  }

  const { registry } = launcher.syntax;
  const parsed =
    registry === "npm" ? parseNpmSpec(found.spec) : parsePypiSpec(found.spec);
  if (!parsed) return untracked("not_from_registry");

  const { at, ...spec } = parsed;
  return {
    ...launch,
    registry,
    ...spec,
    withVersion: (version) => withSpec(at(version)),
  };
}
