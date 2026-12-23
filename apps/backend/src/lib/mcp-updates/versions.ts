import type {
  PackageRegistry,
  PackageRelease,
  VersionChange,
} from "@repo/zod-types";
import semver from "semver";

/**
 * Comparison of npm (semantic versioning) and PyPI (PEP 440) versions. The
 * release tags of git repositories are read like the latter.
 */

/** A version that is a commit: nothing in it tells which one is newer. */
export const isCommit = (version: string): boolean =>
  /^[0-9a-f]{40}$/.test(version);

const PEP440 =
  /^v?(?:(\d+)!)?(\d+(?:\.\d+)*)(?:[._-]?(a|b|c|rc|alpha|beta|pre|preview)[._-]?(\d*))?(?:-(\d+)|[._-]?(post|rev|r)[._-]?(\d*))?(?:[._-]?(dev)[._-]?(\d*))?(?:\+([a-z0-9]+(?:[._-][a-z0-9]+)*))?$/i;

const PRERELEASE_PHASES: Record<string, number> = {
  a: 1,
  alpha: 1,
  b: 2,
  beta: 2,
  c: 3,
  rc: 3,
  pre: 3,
  preview: 3,
};

interface Pep440Version {
  /** Compared item by item; the order follows PEP 440. */
  key: number[];
  release: number[];
  prerelease: boolean;
}

function parsePep440(version: string): Pep440Version | undefined {
  const match = PEP440.exec(version.trim());
  if (!match) return undefined;
  const [, epoch, release, pre, preNumber, implicitPost, post, postNumber] =
    match;
  const dev = match[8];
  const devNumber = match[9];

  const numbers = release.split(".").map(Number);
  const isPost = implicitPost !== undefined || post !== undefined;
  // 1.0.dev1 < 1.0a1 < 1.0b1 < 1.0rc1 < 1.0 < 1.0.post1
  const phase = pre
    ? PRERELEASE_PHASES[pre.toLowerCase()]
    : dev && !isPost
      ? 0
      : 4;
  return {
    key: [
      Number(epoch ?? 0),
      ...Array.from({ length: 6 }, (_, index) => numbers[index] ?? 0),
      phase,
      Number(preNumber || 0),
      isPost ? Number(implicitPost ?? (postNumber || 0)) + 1 : 0,
      dev ? Number(devNumber || 0) : Number.MAX_SAFE_INTEGER,
    ],
    release: numbers,
    prerelease: pre !== undefined || dev !== undefined,
  };
}

/** A git tag that names a version, such as "v1.2.0". */
export const isReleaseTag = (tag: string): boolean =>
  tag.length <= 100 && /^v?\d+\.\d/.test(tag) && parsePep440(tag) !== undefined;

/** Negative when `a` is older than `b`; versions it cannot read are oldest. */
export function compareVersions(
  registry: PackageRegistry,
  a: string,
  b: string,
): number {
  if (registry === "npm") {
    const [left, right] = [semver.parse(a), semver.parse(b)];
    if (!left || !right) return Number(Boolean(left)) - Number(Boolean(right));
    return left.compare(right);
  }
  const [left, right] = [parsePep440(a), parsePep440(b)];
  if (!left || !right) return Number(Boolean(left)) - Number(Boolean(right));
  for (let index = 0; index < left.key.length; index++) {
    const difference = left.key[index] - right.key[index];
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * Whether to move from `current` to `candidate`. A version its maintainers
 * withdrew gives way to the one they recommend even when that one has a lower
 * number: a package that leaves date-based versions goes from 2025.3.28 to
 * 1.0.0.
 */
export function supersedes(
  registry: PackageRegistry,
  candidate: string,
  current: string,
  currentWithdrawn: boolean,
): boolean {
  // MetaMCP only offers the newest commit of the branch
  if (isCommit(candidate)) return candidate !== current;
  const difference = compareVersions(registry, candidate, current);
  return difference > 0 || (difference !== 0 && currentWithdrawn);
}

export function isPrerelease(
  registry: PackageRegistry,
  version: string,
): boolean {
  return registry === "npm"
    ? (semver.prerelease(version)?.length ?? 0) > 0
    : (parsePep440(version)?.prerelease ?? true);
}

function releaseNumbers(
  registry: PackageRegistry,
  version: string,
): number[] | undefined {
  if (registry === "npm") {
    const parsed = semver.parse(version);
    return parsed ? [parsed.major, parsed.minor, parsed.patch] : undefined;
  }
  return parsePep440(version)?.release;
}

/** What an update from `from` to `to` changes; major when in doubt. */
export function versionChange(
  registry: PackageRegistry,
  from: string,
  to: string,
): VersionChange {
  const before = releaseNumbers(registry, from);
  const after = releaseNumbers(registry, to);
  if (!before || !after || compareVersions(registry, to, from) < 0) {
    return "major";
  }
  const at = (numbers: number[], index: number) => numbers[index] ?? 0;
  if (at(before, 0) !== at(after, 0)) return "major";
  if (at(before, 1) !== at(after, 1)) {
    // Before 1.0, the second number announces incompatible changes
    return at(before, 0) === 0 ? "major" : "minor";
  }
  return "patch";
}

const LEVELS: Record<VersionChange, number> = { patch: 0, minor: 1, major: 2 };

/**
 * The version an automatic update installs: the newest one that changes no
 * more than `level`, not withdrawn, old enough, not past the `latest` its
 * maintainers recommend, and not the one that was skipped.
 *
 * `passedOver` is set when someone went back from version `upTo`: what was out
 * by then, up to that version, was turned down.
 *
 * Commits have no level, and follow the order of `releases`, newest first.
 */
export function automaticTarget(options: {
  registry: PackageRegistry;
  releases: PackageRelease[];
  current: string;
  currentWithdrawn?: boolean;
  latest: string;
  level: VersionChange;
  minAgeMs: number;
  skipped?: string | null;
  passedOver?: { upTo: string; at: Date } | null;
  now?: number;
}): string | undefined {
  const { registry, latest, passedOver } = options;
  const commits = isCommit(latest)
    ? options.releases.map(({ version }) => version)
    : undefined;
  // Pins may shorten a commit
  const current = commits
    ? commits.find((commit) => commit.startsWith(options.current.toLowerCase()))
    : options.current;
  // Not a commit of the branch: what is newer cannot be told
  if (current === undefined) return undefined;
  const age = (commit: string) => {
    const index = commits?.indexOf(commit) ?? -1;
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  const compare = (a: string, b: string) =>
    commits ? age(b) - age(a) : compareVersions(registry, a, b);
  const level = commits ? "major" : options.level;
  const publishedBefore = (options.now ?? Date.now()) - options.minAgeMs;
  // Numbered again from lower: only the recommended line of versions counts
  const isRenumbered =
    options.currentWithdrawn === true && compare(latest, current) < 0;
  let target: string | undefined;
  for (const release of options.releases) {
    const { version } = release;
    if (
      release.withdrawn ||
      release.prerelease ||
      version === options.skipped ||
      (passedOver &&
        compare(version, passedOver.upTo) <= 0 &&
        !(release.publishedAt && release.publishedAt > passedOver.at)) ||
      // Without a date, its age cannot be told
      (options.minAgeMs > 0 &&
        (!release.publishedAt ||
          release.publishedAt.getTime() > publishedBefore)) ||
      (!isRenumbered && compare(version, current) <= 0) ||
      compare(version, latest) > 0 ||
      LEVELS[versionChange(registry, current, version)] > LEVELS[level]
    ) {
      continue;
    }
    if (!target || compare(version, target) > 0) {
      target = version;
    }
  }
  return target;
}
