import { describe, expect, it } from "vitest";

import { parseServerLaunch } from "./package-launch";

const COMMIT = "2d4c2362d2ea5e1cc7c3b1d1a2f94c4c4b0f4b6e";

const launchOf = (command: string, ...args: string[]) => {
  const launch = parseServerLaunch({ type: "STDIO", command, args, env: {} });
  if (!launch.tracked) throw new Error(launch.reason);
  return launch;
};

describe("servers installed from git", () => {
  it.each([
    ["git+https://github.com/Owner/Tool", "none", null],
    ["git+https://github.com/owner/tool.git@v1.2.0", "exact", "v1.2.0"],
    [`git+https://github.com/owner/tool@${COMMIT}`, "exact", COMMIT],
    ["git+https://github.com/owner/tool@2d4c236", "exact", "2d4c236"],
    ["tool[cli] @ git+https://github.com/owner/tool@1.2", "exact", "1.2"],
    ["git+ssh://git@github.com/owner/tool.git", "none", null],
    ["git+https://user:pa@ss@github.com/owner/tool", "none", null],
    ["git+https://github.com/owner/tool#subdirectory=a", "none", null],
  ])("reads %s for uvx", (spec, pin, version) => {
    expect(launchOf("uvx", "--from", spec, "tool")).toMatchObject({
      registry: "git",
      name: "github.com/owner/tool",
      pin,
      version,
    });
  });

  it.each([
    ["owner/tool", "github.com/owner/tool", "none"],
    ["github:owner/tool#v1.2.0", "github.com/owner/tool", "exact"],
    ["gitlab:owner/tool#dev", "gitlab.com/owner/tool@dev", "tag"],
    ["git+https://git.example.com:8443/a/b/tool.git", null, "none"],
    ["git+ssh://git@example.com/owner/tool.git#dev", null, "tag"],
  ])("reads %s for npx", (spec, name, pin) => {
    const launch = launchOf("npx", "-y", spec);
    expect(launch).toMatchObject({ registry: "git", pin });
    if (name) expect(launch.name).toBe(name);
  });

  it("follows a branch by its name, which is not a version", () => {
    expect(
      launchOf("uvx", "git+https://github.com/owner/tool@feat/x"),
    ).toMatchObject({
      name: "github.com/owner/tool@feat/x",
      pin: "tag",
      version: null,
      git: { remote: "https://github.com/owner/tool", ref: "feat/x" },
    });
  });

  it("never shows the credentials of the address", () => {
    const launch = launchOf(
      "uvx",
      "git+https://user:secret@example.com/owner/tool@dev",
    );
    expect(launch.name).toBe("example.com/owner/tool@dev");
    expect(launch.git?.remote).toBe(
      "https://user:secret@example.com/owner/tool",
    );
  });

  it.each([
    [
      "uvx",
      "git+https://github.com/o/t",
      `git+https://github.com/o/t@${COMMIT}`,
    ],
    [
      "uvx",
      "tool @ git+https://u:p@github.com/o/t@v1.0#subdirectory=a",
      `tool @ git+https://u:p@github.com/o/t@${COMMIT}#subdirectory=a`,
    ],
    ["npx", "o/t", `o/t#${COMMIT}`],
    [
      "npx",
      "git+https://github.com/o/t#dev",
      `git+https://github.com/o/t#${COMMIT}`,
    ],
  ])("moves %s %s to a commit", (command, spec, moved) => {
    expect(launchOf(command, spec, "-v").withVersion(COMMIT)).toEqual([
      moved,
      "-v",
    ]);
  });

  it.each([
    ["uvx", "git+file:///srv/tool"],
    ["uvx", "git+https://github.com/o/t@--upload-pack=x"],
    ["uvx", "git+https://github.com/o/t@+main:refs/x"],
    ["uvx", "git+https://github.com/"],
    ["uvx", "evil git+https://github.com/o/t"],
    ["npx", "git+ext::sh%20-c%20id"],
    ["npx", "git+https://github.com/o/t#semver:^1.0"],
    ["npx", "constructor:o/t"],
    ["npx", "file:o/t"],
  ])("does not follow %s %s", (command, spec) => {
    expect(
      parseServerLaunch({ type: "STDIO", command, args: [spec], env: {} }),
    ).toEqual({ tracked: false, reason: "not_from_registry" });
  });
});
