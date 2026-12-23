import type { PackageRelease } from "@repo/zod-types";

import logger from "@/utils/logger";

import { ProgramError, runIsolated } from "../stdio-transport/run-isolated";
import { type GitSource, repositoryPage } from "./git-source";
import { type PackageInfo, RegistryError } from "./registries";
import { compareVersions, isPrerelease, isReleaseTag } from "./versions";

/**
 * What is new in the git repository a server is installed from: the commits
 * of the branch it follows or, once it is pinned to a release tag, the other
 * release tags.
 *
 * git only downloads the history, not the files. The repository is the choice
 * of whoever configured the server, so git runs with the access of the server
 * and no more: starting the server contacts the same host.
 */

const TIMEOUT_MS = 60_000;
const CACHE_MS = 10 * 60 * 1000;
const LISTED_COMMITS = 1_000;

/**
 * <remote> <ref, empty for the default branch> <version in use, or empty>
 * <"tags" or "commits">. Prints a line per fact.
 */
const SCRIPT = `
set -eu
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
remote=$1 ref=\${2:-HEAD} current=$3
dir=$(mktemp -d "\${TMPDIR:-/tmp}/metamcp-git.XXXXXX")
trap 'rm -rf "$dir"' EXIT
trap 'exit 1' HUP INT TERM
cd "$dir"
git init -q --bare .
git remote add origin "$remote"
fetch() { git fetch -q --filter=tree:0 --no-tags origin "$@"; }
if [ "$4" = tags ]; then
  fetch '+refs/tags/*:refs/tags/*'
  tags() { git for-each-ref --format="tag %(refname:strip=2) %(creatordate:iso-strict)$1" refs/tags; }
  tags " %(ahead-behind:refs/tags/$current)" 2>/dev/null || tags ""
else
  fetch "+$ref:refs/metamcp/followed"
  if [ -n "$current" ]; then
    git cat-file -e "$current^{commit}" 2>/dev/null || fetch "$current" 2>/dev/null || true
    behind=$(git rev-list --count "$current..refs/metamcp/followed" 2>/dev/null) && echo "behind $behind"
  fi
  git log --first-parent -n ${LISTED_COMMITS} --format='commit %H %cI %s' refs/metamcp/followed
fi
`;

/** The reason git gives, without the address: it may hold credentials. */
function explain(error: unknown, repository: string, ref: string | null) {
  const { stderr = "", message } =
    error instanceof ProgramError ? error : { message: String(error) };
  if (/couldn't find remote ref/i.test(stderr)) {
    return ref
      ? `${repository} has no branch or tag ${ref}`
      : `${repository} is empty`;
  }
  if (
    /could not resolve|connect to|timed out|took too long/i.test(
      `${message} ${stderr}`,
    )
  ) {
    return `Could not reach ${repository.split("/", 1)[0]}`;
  }
  if (
    /not found|authentication|could not read|permission denied/i.test(stderr)
  ) {
    return `${repository} does not exist, or asks for credentials`;
  }
  logger.debug(`git could not read ${repository}: ${message}`);
  return `git could not read ${repository}`;
}

const lineParts = (line: string, count: number): string[] => {
  const parts = line.split(" ");
  return [...parts.slice(0, count), parts.slice(count).join(" ")];
};

/** Reads what SCRIPT printed. */
export function parseHistory(
  output: string,
  repositoryUrl: string | null = null,
): PackageInfo {
  const releases: PackageRelease[] = [];
  const behindTag = new Map<string, number>();
  let commitsBehind: number | null = null;
  for (const line of output.split("\n")) {
    const [kind, version, date, rest] = lineParts(line, 3);
    if (kind === "behind") {
      commitsBehind = Number(version);
    } else if (kind === "commit") {
      releases.push({
        version,
        publishedAt: new Date(date),
        prerelease: false,
        withdrawn: false,
        title: rest.slice(0, 200),
      });
    } else if (kind === "tag" && isReleaseTag(version)) {
      releases.push({
        version,
        publishedAt: date ? new Date(date) : null,
        prerelease: isPrerelease("git", version),
        withdrawn: false,
      });
      const ahead = Number.parseInt(rest, 10);
      if (!Number.isNaN(ahead)) behindTag.set(version, ahead);
    }
  }
  const isTags = releases.some(({ version }) => isReleaseTag(version));
  if (isTags) {
    releases.sort((a, b) => compareVersions("git", b.version, a.version));
  }
  const latest =
    (releases.find(({ prerelease }) => !prerelease) ?? releases[0])?.version ??
    null;
  return {
    releases,
    latest,
    withdrawn: new Map(),
    repositoryUrl,
    commitsBehind: isTags
      ? latest
        ? (behindTag.get(latest) ?? null)
        : null
      : commitsBehind,
  };
}

interface Question {
  source: GitSource & { repository: string };
  /** The commit or tag in use, null when it is not known. */
  current: string | null;
  /** The server it is asked for, and the variables it runs with. */
  owner: string;
  env: Record<string, string>;
}

async function readRepository(question: Question): Promise<PackageInfo> {
  const { source, current, owner, env } = question;
  const isTag = source.ref !== null && isReleaseTag(source.ref);
  // A pinned commit is compared with the default branch
  const followed = source.ref === current ? "" : (source.ref ?? "");
  try {
    return parseHistory(
      await runIsolated(
        {
          command: "/bin/sh",
          args: [
            ...["-c", SCRIPT, "sh", source.remote],
            ...[followed, current ?? "", isTag ? "tags" : "commits"],
          ],
          env: {
            GIT_SSH_COMMAND: "ssh -o BatchMode=yes",
            ...env,
            GIT_ALLOW_PROTOCOL: "https:http:ssh",
            GIT_TERMINAL_PROMPT: "0",
            GIT_NO_LAZY_FETCH: "1",
            LC_ALL: "C",
          },
        },
        owner,
        TIMEOUT_MS,
      ),
      repositoryPage(source.remote),
    );
  } catch (error) {
    throw new RegistryError(explain(error, source.repository, source.ref));
  }
}

const cache = new Map<string, { at: number; info: Promise<PackageInfo> }>();

/** What the repository of a server holds, asked at most every 10 minutes. */
export function fetchRepository(
  question: Question,
  options: { fresh?: boolean } = {},
): Promise<PackageInfo> {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now - entry.at > CACHE_MS) cache.delete(key);
  }
  const { source, current, owner } = question;
  const key = JSON.stringify([owner, source.remote, source.ref, current]);
  const cached = cache.get(key);
  if (cached && !options.fresh) return cached.info;

  const info = readRepository(question);
  cache.set(key, { at: now, info });
  // An error is not kept
  info.catch(() => {
    if (cache.get(key)?.info === info) cache.delete(key);
  });
  return info;
}
