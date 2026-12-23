import type { PackageRegistry, VersionPin } from "@repo/zod-types";

import { isReleaseTag } from "./versions";

/**
 * Packages installed from a git repository, as uvx and npx name them:
 * "git+https://github.com/owner/project@v1.2.0", "github:owner/project#dev".
 */

export interface GitSource {
  /** Where git finds the repository; it may hold credentials. */
  remote: string;
  /** The branch, tag or commit asked for; null for the default branch. */
  ref: string | null;
}

export interface GitSpec extends GitSource {
  /** The repository without credentials: "github.com/owner/project". */
  repository: string;
  pin: VersionPin;
  /** The same package at another commit or tag. */
  at(ref: string): string;
}

// Neither an option nor a refspec for git
const REF = /^\w[\w./+-]{0,199}$/;
const COMMIT = /^[0-9a-f]{7,40}$/i;

const HOSTS = new Map([
  ["github", "github.com"],
  ["gitlab", "gitlab.com"],
  ["bitbucket", "bitbucket.org"],
]);

/** "github.com/owner/project" for any address of this repository. */
export function repositoryOf(remote: string): string | undefined {
  try {
    const { protocol, host, pathname } = new URL(remote);
    // The others can run a program (ext::) or read local files
    if (!["https:", "http:", "ssh:"].includes(protocol) || /\s/.test(remote)) {
      return undefined;
    }
    const project = pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
    return host && project ? `${host}/${project}`.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

/** The page of a repository, for people. */
export function repositoryPage(remote: string): string | null {
  const repository = repositoryOf(remote);
  if (!repository) return null;
  const { protocol, host, hostname } = new URL(remote);
  const project = repository.slice(host.length);
  // The port of ssh is not that of the website
  return protocol === "ssh:"
    ? `https://${hostname}${project}`
    : `${protocol}//${host}${project}`;
}

/** What follows a commit or a release tag only changes on demand. */
const pinOf = (ref: string | null): VersionPin =>
  ref === null
    ? "none"
    : COMMIT.test(ref) || isReleaseTag(ref)
      ? "exact"
      : "tag";

function gitSpec(
  source: GitSource,
  at: (ref: string) => string,
): GitSpec | undefined {
  const repository = repositoryOf(source.remote);
  if (!repository || (source.ref !== null && !REF.test(source.ref))) {
    return undefined;
  }
  return { ...source, repository, pin: pinOf(source.ref), at };
}

/** "[name @ ]git+<url>[@ref][#subdirectory=...]" */
function parsePypiGitSpec(spec: string): GitSpec | undefined {
  const start = spec.indexOf("git+");
  const name = spec.slice(0, start);
  if (start === -1 || (name.trim() !== "" && !name.trimEnd().endsWith("@"))) {
    return undefined;
  }
  const [address] = spec.slice(start + 4).split("#", 1);
  const fragment = spec.slice(start + 4 + address.length);
  // An "@" before the path belongs to the credentials
  const path = address.indexOf("/", address.indexOf("://") + 3);
  const separator = address.lastIndexOf("@");
  const hasRef = path !== -1 && separator > path;
  const remote = hasRef ? address.slice(0, separator) : address;
  return gitSpec(
    { remote, ref: hasRef ? address.slice(separator + 1) : null },
    (ref) => `${name}git+${remote}@${ref}${fragment}`,
  );
}

/** "git+<url>[#ref]", "github:owner/project[#ref]", "owner/project[#ref]" */
function parseNpmGitSpec(spec: string): GitSpec | undefined {
  const [address] = spec.split("#", 1);
  const ref = spec.slice(address.length + 1) || null;
  const hosted = /^(?:(\w+):)?([\w-][\w.-]*\/[\w.-]+)$/.exec(address);
  const host = hosted && HOSTS.get(hosted[1] ?? "github");
  const remote = host
    ? `https://${host}/${hosted[2]}`
    : address.startsWith("git+")
      ? address.slice(4)
      : undefined;
  if (!remote) return undefined;
  return gitSpec({ remote, ref }, (next) => `${address}#${next}`);
}

export const parseGitSpec = (
  spec: string,
  registry: PackageRegistry,
): GitSpec | undefined =>
  registry === "npm" ? parseNpmGitSpec(spec) : parsePypiGitSpec(spec);
