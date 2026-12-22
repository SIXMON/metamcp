import { afterEach, describe, expect, it, vi } from "vitest";

const { guardedFetch } = vi.hoisted(() => ({ guardedFetch: vi.fn() }));
vi.mock("../net/egress-guard", () => ({ guardedFetch }));

import {
  fetchAdvisories,
  fetchPackage,
  repositoryPage,
  versionOfFile,
} from "./registries";

const answer = (body: unknown, status = 200) =>
  guardedFetch.mockResolvedValueOnce(
    new Response(JSON.stringify(body), { status }),
  );

afterEach(() => {
  guardedFetch.mockReset();
  vi.unstubAllEnvs();
});

describe("npm", () => {
  const document = {
    "dist-tags": { latest: "1.1.0", next: "2.0.0-beta.1" },
    time: { "1.0.0": "2026-01-01T00:00:00Z", "1.1.0": "2026-02-01T00:00:00Z" },
    versions: {
      "1.0.0": { deprecated: "Use 1.1" },
      "1.1.0": {},
      "2.0.0-beta.1": {},
    },
    repository: { url: "git+https://github.com/o/r.git" },
  };

  it("reads releases, the recommended version and deprecations", async () => {
    answer(document);
    const info = await fetchPackage("npm", "@s/one");
    expect(guardedFetch.mock.calls[0][0]).toBe(
      "https://registry.npmjs.org/@s%2fone",
    );
    expect(info.latest).toBe("1.1.0");
    expect(info.withdrawn.get("1.0.0")).toBe("Use 1.1");
    expect(info.repositoryUrl).toBe("https://github.com/o/r");
    expect(info.releases.map(({ version }) => version)).toEqual([
      "2.0.0-beta.1",
      "1.1.0",
      "1.0.0",
    ]);
    expect(info.releases[0]).toMatchObject({
      prerelease: true,
      publishedAt: null,
    });
  });

  it("does not recommend a withdrawn version", async () => {
    answer({
      "dist-tags": { latest: "1.1.0" },
      versions: { "1.0.0": {}, "1.1.0": { deprecated: "Broken" } },
    });
    expect((await fetchPackage("npm", "two")).latest).toBe("1.0.0");
  });

  it("asks once for the servers that share a package, and again after a failure", async () => {
    answer({}, 503);
    await expect(fetchPackage("npm", "three")).rejects.toThrow(
      "registry.npmjs.org answered with HTTP 503",
    );
    answer(document);
    await Promise.all([
      fetchPackage("npm", "three"),
      fetchPackage("npm", "three"),
    ]);
    expect(guardedFetch).toHaveBeenCalledTimes(2);
  });

  it("uses the registry of the operator", async () => {
    vi.stubEnv("MCP_NPM_REGISTRY_URL", "https://npm.example.com/");
    answer(document);
    await fetchPackage("npm", "four");
    expect(guardedFetch.mock.calls[0][0]).toBe("https://npm.example.com/four");
  });
});

describe("PyPI", () => {
  it("reads versions from file names", () => {
    expect(
      versionOfFile("mcp_server-1.2.0-py3-none-any.whl", "mcp-server"),
    ).toBe("1.2.0");
    expect(versionOfFile("mcp_server-1.2.0.tar.gz", "mcp-server")).toBe(
      "1.2.0",
    );
    expect(versionOfFile("MCP.Server-1.2.0.zip", "mcp-server")).toBe("1.2.0");
    expect(versionOfFile("other-1.2.0.tar.gz", "mcp-server")).toBeNull();
  });

  it("takes the newest usable version, dated by its first file", async () => {
    answer({
      files: [
        { filename: "a_b-1.0.tar.gz", "upload-time": "2026-01-02T00:00:00Z" },
        {
          filename: "a_b-1.0-py3-none-any.whl",
          "upload-time": "2026-01-01T00:00:00Z",
        },
        { filename: "a_b-1.1.tar.gz", yanked: "Broken" },
        { filename: "a_b-2.0rc1.tar.gz" },
      ],
    });
    const info = await fetchPackage("pypi", "A.B");
    expect(guardedFetch.mock.calls[0][0]).toBe("https://pypi.org/simple/a-b/");
    expect(info.latest).toBe("1.0");
    expect(info.withdrawn.get("1.1")).toBe("Broken");
    expect(info.releases.at(-1)?.publishedAt?.toISOString()).toBe(
      "2026-01-01T00:00:00.000Z",
    );
  });
});

describe("vulnerabilities", () => {
  it("lists each one once, the most severe first", async () => {
    answer({
      vulns: [
        { id: "GHSA-1", database_specific: { severity: "LOW" } },
        {
          id: "GHSA-2",
          aliases: ["CVE-1"],
          summary: "Command injection",
          database_specific: { severity: "CRITICAL" },
        },
        { id: "PYSEC-9", aliases: ["CVE-1"] },
        { id: "GHSA-3", withdrawn: "2026-01-01" },
      ],
    });
    const found = await fetchAdvisories("npm", "mcp-remote", "0.1.0");
    expect(found.map(({ id }) => id)).toEqual(["GHSA-2", "GHSA-1"]);
    expect(found[0].severity).toBe("CRITICAL");
  });
});

describe("repository links", () => {
  it("only gives https web addresses", () => {
    expect(repositoryPage("github:o/r")).toBe("https://github.com/o/r");
    expect(repositoryPage("git@github.com:o/r.git")).toBe(
      "https://github.com/o/r",
    );
    expect(repositoryPage({ url: "git+ssh://git@github.com/o/r.git" })).toBe(
      "https://github.com/o/r",
    );
    expect(repositoryPage("https://u:p@git.example.com/o/r")).toBe(
      "https://git.example.com/o/r",
    );
    expect(repositoryPage("javascript:alert(1)")).toBeNull();
    expect(repositoryPage(undefined)).toBeNull();
  });
});
