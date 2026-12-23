import type { PackageRelease } from "@repo/zod-types";
import { describe, expect, it } from "vitest";

import {
  automaticTarget,
  compareVersions,
  supersedes,
  versionChange,
} from "./versions";

describe("comparison", () => {
  it("orders PyPI versions as PEP 440 does", () => {
    const ordered = [
      "1.0.dev1",
      "1.0a1",
      "1.0b2",
      "1.0rc1",
      "1.0",
      "1.0.post1",
      "1.0.1",
      "1.2",
      "1.10",
      "2025.4.7",
      "1!0.1",
    ];
    const shuffled = [...ordered].reverse();
    shuffled.sort((a, b) => compareVersions("pypi", a, b));
    expect(shuffled).toEqual(ordered);
    expect(compareVersions("pypi", "1.0", "1.0.0")).toBe(0);
    expect(compareVersions("pypi", "nonsense", "0.1")).toBeLessThan(0);
  });

  it("orders npm versions as semantic versioning does", () => {
    expect(compareVersions("npm", "1.0.0-rc.2", "1.0.0-rc.10")).toBeLessThan(0);
    expect(compareVersions("npm", "1.0.0-rc.1", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("npm", "1.9.0", "1.10.0")).toBeLessThan(0);
  });

  it("takes a second-number change before 1.0 as major", () => {
    expect(versionChange("npm", "0.4.1", "0.5.0")).toBe("major");
    expect(versionChange("npm", "0.4.1", "0.4.2")).toBe("patch");
    expect(versionChange("npm", "1.4.1", "1.5.0")).toBe("minor");
    expect(versionChange("pypi", "1.4", "2.0")).toBe("major");
    expect(versionChange("pypi", "1.4", "1.4.1")).toBe("patch");
    expect(versionChange("pypi", "what", "1.4.1")).toBe("major");
  });
});

describe("packages numbered again from lower", () => {
  // @modelcontextprotocol/server-filesystem, 2025.3.28 -> 2.5.0
  const [old, latest] = ["2025.3.28", "2.5.0"];

  it("proposes the recommended version when the current one is withdrawn", () => {
    expect(supersedes("npm", latest, old, true)).toBe(true);
    expect(supersedes("npm", latest, old, false)).toBe(false);
    expect(supersedes("npm", "1.0.0", "1.0.0", true)).toBe(false);
    expect(versionChange("npm", old, latest)).toBe("major");
  });

  it("goes back in numbers by itself only when any version is accepted", () => {
    const releases = ["2025.7.1", old, latest, "2.4.0"].map((version) => ({
      version,
      publishedAt: new Date(0),
      prerelease: false,
      withdrawn: version.startsWith("2025"),
    }));
    const target = (level: "minor" | "major", currentWithdrawn: boolean) =>
      automaticTarget({
        registry: "npm",
        releases,
        current: old,
        currentWithdrawn,
        latest,
        level,
        minAgeMs: 0,
      });
    expect(target("major", true)).toBe(latest);
    expect(target("minor", true)).toBeUndefined();
    expect(target("major", false)).toBeUndefined();
  });
});

describe("automatic updates", () => {
  const now = Date.parse("2026-12-20T00:00:00Z");
  const day = 24 * 60 * 60 * 1000;
  const release = (
    version: string,
    ageDays: number,
    extra: Partial<PackageRelease> = {},
  ): PackageRelease => ({
    version,
    publishedAt: new Date(now - ageDays * day),
    prerelease: false,
    withdrawn: false,
    ...extra,
  });
  const releases = [
    release("2.0.0", 30),
    release("1.4.0", 2),
    release("1.3.1", 20, { withdrawn: true }),
    release("1.3.0", 20),
    release("1.2.4", 40),
    release("1.2.3", 60),
  ];
  const target = (options: Partial<Parameters<typeof automaticTarget>[0]>) =>
    automaticTarget({
      registry: "npm",
      releases,
      current: "1.2.3",
      latest: "2.0.0",
      level: "minor",
      minAgeMs: 7 * day,
      now,
      ...options,
    });

  it("installs the newest version allowed that is old enough", () => {
    expect(target({})).toBe("1.3.0");
    expect(target({ level: "patch" })).toBe("1.2.4");
    expect(target({ level: "major" })).toBe("2.0.0");
    expect(target({ minAgeMs: 0 })).toBe("1.4.0");
  });

  it("leaves out skipped versions and those past the recommended one", () => {
    expect(target({ skipped: "1.3.0" })).toBe("1.2.4");
    expect(target({ level: "major", latest: "1.3.0" })).toBe("1.3.0");
  });

  it("does not return to what someone went back from", () => {
    const at = new Date(now - 10 * day);
    expect(target({ passedOver: { upTo: "1.3.0", at } })).toBeUndefined();
    // Newer than the version left, or released since
    expect(target({ passedOver: { upTo: "1.2.4", at } })).toBe("1.3.0");
    const since = new Date(now - 30 * day);
    expect(target({ passedOver: { upTo: "1.3.0", at: since } })).toBe("1.3.0");
  });

  it("never installs a version whose age is unknown", () => {
    const undated = [release("1.2.5", 90, { publishedAt: null })];
    expect(target({ releases: undated })).toBeUndefined();
    expect(target({ releases: undated, minAgeMs: 0 })).toBe("1.2.5");
  });

  it("does nothing when the server is up to date", () => {
    expect(target({ current: "2.0.0", level: "major" })).toBeUndefined();
  });
});
