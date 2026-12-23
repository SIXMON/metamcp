import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { fetchRepository, parseHistory } from "./git-repository";
import { automaticTarget } from "./versions";

// A repository of this computer stands for one on the network
vi.mock("../stdio-transport/run-isolated", async (original) => {
  const actual =
    await original<typeof import("../stdio-transport/run-isolated")>();
  return {
    ...actual,
    runIsolated: ((launch, ...rest) =>
      actual.runIsolated(
        { ...launch, env: { ...launch.env, GIT_ALLOW_PROTOCOL: "file" } },
        ...rest,
      )) as typeof actual.runIsolated,
  };
});

let directory: string;
const commits: string[] = [];

const env = {
  ...getDefaultEnvironment(),
  TMPDIR: os.tmpdir(),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

const git = (...args: string[]) =>
  execFileSync("git", args, {
    cwd: directory,
    encoding: "utf8",
    env: {
      ...env,
      GIT_AUTHOR_NAME: "a",
      GIT_AUTHOR_EMAIL: "a@example.com",
      GIT_COMMITTER_NAME: "a",
      GIT_COMMITTER_EMAIL: "a@example.com",
    },
  }).trim();

const commit = (message: string) => {
  git("commit", "-q", "--allow-empty", "-m", message);
  commits.push(git("rev-parse", "HEAD"));
};

const ask = (ref: string | null, current: string | null) =>
  fetchRepository({
    source: {
      remote: `file://${directory}`,
      repository: "example.com/owner/tool",
      ref,
    },
    current,
    owner: "server",
    env,
  });

beforeAll(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "git-repository-"));
  git("init", "-q", "-b", "main");
  git("config", "uploadpack.allowFilter", "true");
  commit("first");
  git("tag", "v1.0.0");
  commit("second");
  commit("third: with a subject");
  git("tag", "v1.1.0");
  git("tag", "v2.0.0-rc1");
  git("tag", "nightly");
  git("checkout", "-q", "-b", "dev", commits[1]);
  commit("on dev");
  git("checkout", "-q", "main");
});
afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

describe("a git repository", () => {
  it("counts the commits a server is late by", async () => {
    const info = await ask(null, commits[0]);
    expect(info).toMatchObject({ latest: commits[2], commitsBehind: 2 });
    expect(info.releases.map(({ version }) => version)).toEqual([
      commits[2],
      commits[1],
      commits[0],
    ]);
    expect(info.releases[0]).toMatchObject({
      title: "third: with a subject",
      withdrawn: false,
      prerelease: false,
    });
    expect(info.releases[0].publishedAt?.getTime()).toBeGreaterThan(0);

    expect(await ask(null, commits[2])).toMatchObject({ commitsBehind: 0 });
  });

  it("follows the branch a server names", async () => {
    expect(await ask("dev", commits[1])).toMatchObject({
      latest: commits[3],
      commitsBehind: 1,
    });
  });

  it("compares a pinned commit, even shortened, with the default branch", async () => {
    const short = commits[1].slice(0, 7);
    expect(await ask(short, short)).toMatchObject({
      latest: commits[2],
      commitsBehind: 1,
    });
  });

  it("lists the release tags for a server pinned to one", async () => {
    const info = await ask("v1.0.0", "v1.0.0");
    expect(info).toMatchObject({ latest: "v1.1.0", commitsBehind: 2 });
    expect(info.releases.map(({ version }) => version)).toEqual([
      "v2.0.0-rc1",
      "v1.1.0",
      "v1.0.0",
    ]);
    // A tag that is gone
    expect(await ask("v0.9.0", "v0.9.0")).toMatchObject({
      latest: "v1.1.0",
      commitsBehind: null,
    });
  });

  it("cannot count from a commit that is not there, or not known", async () => {
    expect(await ask(null, "0".repeat(40))).toMatchObject({
      latest: commits[2],
      commitsBehind: null,
    });
    expect(await ask(null, null)).toMatchObject({ commitsBehind: null });
  });

  it("explains what failed without the address", async () => {
    await expect(ask("gone", null)).rejects.toThrow(
      "example.com/owner/tool has no branch or tag gone",
    );
  });

  it("ignores lines that are not its own", () => {
    expect(parseHistory("warning: x\n\ntag nightly 2026-01-01 0 0\n")).toEqual({
      releases: [],
      latest: null,
      withdrawn: new Map(),
      repositoryUrl: null,
      commitsBehind: null,
    });
  });
});

describe("the commit an automatic update installs", () => {
  const releases = (days: number[]) =>
    days.map((age, index) => ({
      version: String(9 - index).repeat(40),
      publishedAt: new Date(Date.now() - age * 86_400_000),
      prerelease: false,
      withdrawn: false,
    }));
  const target = (current: string, options = {}) =>
    automaticTarget({
      registry: "git",
      releases: releases([1, 4, 8]),
      current,
      latest: "9".repeat(40),
      level: "patch",
      minAgeMs: 3 * 86_400_000,
      ...options,
    });

  it("is the newest that is old enough, whatever the level", () => {
    expect(target("7".repeat(40))).toBe("8".repeat(40));
    expect(target("7777777", { minAgeMs: 0 })).toBe("9".repeat(40));
  });

  it("is none for a commit that is newer, or not on the branch", () => {
    expect(target("8".repeat(40))).toBeUndefined();
    expect(target("a".repeat(40))).toBeUndefined();
  });

  it("is none of those turned down by going back", () => {
    const passedOver = { upTo: "8".repeat(40), at: new Date() };
    expect(target("7".repeat(40), { passedOver })).toBeUndefined();
  });
});
