import type {
  Advisory,
  PackageRegistry,
  PackageRelease,
} from "@repo/zod-types";
import semver from "semver";

import { guardedFetch } from "../net/egress-guard";
import { compareVersions, isPrerelease } from "./versions";

/**
 * What the npm and PyPI registries know of a package, and the known
 * vulnerabilities of a version (osv.dev).
 *
 * The registries are the operator's choice (MCP_NPM_REGISTRY_URL,
 * MCP_PYPI_INDEX_URL), never the one a server names: whoever edits a server
 * would otherwise choose where MetaMCP connects.
 */

export interface PackageInfo {
  /** Newest first. */
  releases: PackageRelease[];
  /** The version its maintainers recommend. */
  latest: string | null;
  /** Why a version should not be used any more, by version. */
  withdrawn: Map<string, string>;
  repositoryUrl: string | null;
  /** From the version in use to the latest; null when it cannot be told. */
  commitsBehind?: number | null;
}

export class RegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegistryError";
  }
}

const TIMEOUT_MS = 15_000;
const MAX_BYTES = 40 * 1024 * 1024;
const CACHE_MS = 10 * 60 * 1000;
const OSV_URL = "https://api.osv.dev/v1/query";
const PUBLIC_NPM = "https://registry.npmjs.org";
const PUBLIC_PYPI = "https://pypi.org/simple";

const baseUrl = (value: string | undefined, fallback: string): string =>
  (value?.trim() || fallback).replace(/\/+$/, "");

const npmRegistry = () => baseUrl(process.env.MCP_NPM_REGISTRY_URL, PUBLIC_NPM);
const pypiIndex = () => baseUrl(process.env.MCP_PYPI_INDEX_URL, PUBLIC_PYPI);

/** The page of a package version, only on the public registries. */
export function packagePage(
  registry: PackageRegistry,
  name: string,
  version: string | null,
): string | null {
  // See `repositoryUrl`: the name alone does not tell the address
  if (registry === "git") return null;
  if (registry === "npm") {
    if (npmRegistry() !== PUBLIC_NPM) return null;
    return `https://www.npmjs.com/package/${name}${version ? `/v/${encodeURIComponent(version)}` : ""}`;
  }
  if (pypiIndex() !== PUBLIC_PYPI) return null;
  return `https://pypi.org/project/${encodeURIComponent(name)}/${version ? `${encodeURIComponent(version)}/` : ""}`;
}

async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new RegistryError("The registry sent an empty answer");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new RegistryError("The answer of the registry is too large");
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RegistryError("The registry did not answer with JSON");
  }
}

async function requestJson(
  url: string,
  what: string,
  init: RequestInit = {},
): Promise<unknown> {
  let response: Response;
  try {
    response = await guardedFetch(url, {
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new RegistryError(
      `Could not reach ${new URL(url).host}${timedOut ? ": it did not answer in time" : ""}`,
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new RegistryError(
      response.status === 404
        ? `${what} does not exist on ${new URL(url).host}`
        : `${new URL(url).host} answered with HTTP ${response.status}`,
    );
  }
  return readJson(response);
}

const toDate = (value: unknown): Date | null => {
  const date = typeof value === "string" ? new Date(value) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** The web address of a repository, from the forms package.json allows. */
export function repositoryPage(repository: unknown): string | null {
  const url =
    typeof repository === "string" ? repository : record(repository).url;
  if (typeof url !== "string") return null;
  const shorthand = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(url);
  const candidate = shorthand
    ? `https://github.com/${shorthand[1]}`
    : url
        .replace(/^git\+/, "")
        .replace(/^(?:ssh:\/\/)?git@([^:/]+)[:/]/, "https://$1/")
        .replace(/^git:\/\//, "https://");
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return null;
    return `https://${parsed.host}${parsed.pathname.replace(/\.git$/, "")}`;
  } catch {
    return null;
  }
}

async function npmPackage(name: string): Promise<PackageInfo> {
  const document = record(
    await requestJson(
      `${npmRegistry()}/${name.replaceAll("/", "%2f")}`,
      `The package ${name}`,
      { headers: { Accept: "application/json" } },
    ),
  );
  const time = record(document.time);
  const withdrawn = new Map<string, string>();
  const releases = Object.entries(record(document.versions)).flatMap(
    ([version, manifest]): PackageRelease[] => {
      if (!semver.valid(version)) return [];
      const { deprecated } = record(manifest);
      if (deprecated) {
        withdrawn.set(
          version,
          typeof deprecated === "string" ? deprecated : "Deprecated",
        );
      }
      return [
        {
          version,
          publishedAt: toDate(time[version]),
          prerelease: isPrerelease("npm", version),
          withdrawn: withdrawn.has(version),
        },
      ];
    },
  );
  const latest = record(document["dist-tags"]).latest;
  return finish("npm", {
    releases,
    latest: typeof latest === "string" ? latest : null,
    withdrawn,
    repositoryUrl: repositoryPage(document.repository),
  });
}

/** PyPI names are compared without case, dots or repeated separators. */
export const normalizePypiName = (name: string): string =>
  name.toLowerCase().replace(/[-_.]+/g, "-");

/** The version in the name of a wheel or source archive. */
export function versionOfFile(
  filename: string,
  packageName: string,
): string | null {
  // Longer than what file systems and PyPI accept
  if (filename.length > 255) return null;
  if (filename.endsWith(".whl")) {
    return filename.split("-")[1] ?? null;
  }
  const stem = filename.replace(/\.(tar\.(gz|bz2|xz)|tgz|zip)$/, "");
  // The archive starts with the name, however it is spelled
  const name = normalizePypiName(packageName);
  for (let i = stem.indexOf("-"); i !== -1; i = stem.indexOf("-", i + 1)) {
    if (normalizePypiName(stem.slice(0, i)) === name) {
      return stem.slice(i + 1) || null;
    }
  }
  return null;
}

async function pypiPackage(name: string): Promise<PackageInfo> {
  const normalized = normalizePypiName(name);
  const document = record(
    await requestJson(`${pypiIndex()}/${normalized}/`, `The package ${name}`, {
      headers: { Accept: "application/vnd.pypi.simple.v1+json" },
    }),
  );

  const byVersion = new Map<
    string,
    { publishedAt: Date | null; yanked: (string | null)[] }
  >();
  for (const item of Array.isArray(document.files) ? document.files : []) {
    const file = record(item);
    const version =
      typeof file.filename === "string"
        ? versionOfFile(file.filename, name)
        : null;
    if (!version) continue;
    const release = byVersion.get(version) ?? { publishedAt: null, yanked: [] };
    const uploaded = toDate(file["upload-time"]);
    if (uploaded && (!release.publishedAt || uploaded < release.publishedAt)) {
      release.publishedAt = uploaded;
    }
    release.yanked.push(
      file.yanked
        ? typeof file.yanked === "string"
          ? file.yanked
          : "Withdrawn by its maintainers"
        : null,
    );
    byVersion.set(version, release);
  }

  const withdrawn = new Map<string, string>();
  const releases = [...byVersion].map(
    ([version, { publishedAt, yanked }]): PackageRelease => {
      // Withdrawn once every file is
      if (yanked.every((reason) => reason !== null)) {
        withdrawn.set(version, yanked[0] ?? "Withdrawn by its maintainers");
      }
      return {
        version,
        publishedAt,
        prerelease: isPrerelease("pypi", version),
        withdrawn: withdrawn.has(version),
      };
    },
  );
  return finish("pypi", {
    releases,
    latest: null,
    withdrawn,
    repositoryUrl: null,
  });
}

function finish(registry: PackageRegistry, info: PackageInfo): PackageInfo {
  info.releases.sort((a, b) => compareVersions(registry, b.version, a.version));
  const isAvailable = info.releases.some(
    ({ version, withdrawn }) => version === info.latest && !withdrawn,
  );
  if (!isAvailable) {
    // No recommendation, or a withdrawn one: the newest usable version
    info.latest =
      info.releases.find((r) => !r.withdrawn && !r.prerelease)?.version ??
      info.releases.find((r) => !r.withdrawn)?.version ??
      null;
  }
  return info;
}

const cache = new Map<string, { at: number; info: Promise<PackageInfo> }>();

/** What the registry knows of a package, asked at most every 10 minutes. */
export function fetchPackage(
  registry: PackageRegistry,
  name: string,
  options: { fresh?: boolean } = {},
): Promise<PackageInfo> {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now - entry.at > CACHE_MS) cache.delete(key);
  }
  const key = `${registry}:${name}`;
  const cached = cache.get(key);
  if (cached && !options.fresh) return cached.info;

  const info = registry === "npm" ? npmPackage(name) : pypiPackage(name);
  cache.set(key, { at: now, info });
  // An error is not kept
  info.catch(() => {
    if (cache.get(key)?.info === info) cache.delete(key);
  });
  return info;
}

const SEVERITIES = ["CRITICAL", "HIGH", "MODERATE", "MEDIUM", "LOW"];

/** The known vulnerabilities of a version, the most severe first. */
export async function fetchAdvisories(
  registry: PackageRegistry,
  name: string,
  version: string,
): Promise<Advisory[]> {
  const answer = record(
    await requestJson(OSV_URL, "This query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        package: { name, ecosystem: registry === "npm" ? "npm" : "PyPI" },
        version,
      }),
    }),
  );
  const rank = (severity: string | null) => {
    const index = SEVERITIES.indexOf(severity ?? "");
    return index === -1 ? SEVERITIES.length : index;
  };
  const seen = new Set<string>();
  return (Array.isArray(answer.vulns) ? answer.vulns : [])
    .map(record)
    .flatMap((vulnerability): Advisory[] => {
      const { id, aliases, summary } = vulnerability;
      if (typeof id !== "string" || vulnerability.withdrawn) return [];
      // The same one is often listed by several databases
      const names = [id, ...(Array.isArray(aliases) ? aliases : [])];
      const known = names.some((alias) => seen.has(String(alias)));
      names.forEach((alias) => seen.add(String(alias)));
      if (known) return [];
      const severity = record(vulnerability.database_specific).severity;
      return [
        {
          id,
          summary: typeof summary === "string" ? summary.slice(0, 300) : null,
          // Malicious packages carry no severity
          severity: id.startsWith("MAL-")
            ? "CRITICAL"
            : typeof severity === "string"
              ? severity.toUpperCase()
              : null,
          url: `https://osv.dev/vulnerability/${encodeURIComponent(id)}`,
        },
      ];
    })
    .sort((a, b) => rank(a.severity) - rank(b.severity))
    .slice(0, 20);
}
