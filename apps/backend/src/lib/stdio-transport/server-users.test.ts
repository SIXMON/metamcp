import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServerUsers } from "./server-users";

let directory: string;
const chown = vi.fn();
const users = (count = 3) =>
  new ServerUsers({ directory, first: 20_000, count, chown });

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "server-users-"));
  chown.mockClear();
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

describe("the users of STDIO servers", () => {
  it("gives each server a user and a private folder", () => {
    const pool = users();
    const a = pool.userOf("a");
    const b = pool.userOf("b");

    expect(a).toEqual({ uid: 20_000, home: path.join(directory, "20000") });
    expect(b.uid).toBe(20_001);
    expect(fs.statSync(a.home).mode & 0o777).toBe(0o700);
    expect(chown).toHaveBeenCalledWith(a.home, 20_000);
  });

  it("keeps the user of a server across restarts: it owns its files", () => {
    users().userOf("a");
    const { uid } = users().userOf("b");

    expect(users().userOf("b").uid).toBe(uid);
    expect(users().userOf("a").uid).not.toBe(uid);
  });

  it("clears the folder of a deleted server before its user serves again", async () => {
    const pool = users();
    const a = pool.userOf("a");
    const b = pool.userOf("b");
    fs.writeFileSync(path.join(a.home, "token"), "private");
    const clear = vi.fn(async ({ home }: { home: string }) => {
      fs.rmSync(path.join(home, "token"));
    });

    await pool.retain(new Set(["b"]), clear);

    expect(clear).toHaveBeenCalledExactlyOnceWith(a);
    expect(fs.existsSync(a.home)).toBe(false);
    expect(pool.userOf("b")).toEqual(b);
    // The one never used comes first
    expect(pool.userOf("c").uid).toBe(20_002);
    expect(pool.userOf("d").uid).toBe(20_000);
  });

  it("does not give the folder of an unknown server to another one", async () => {
    fs.mkdirSync(path.join(directory, "20000"));
    fs.writeFileSync(path.join(directory, "index.json"), "damaged");
    const pool = users();

    expect(pool.userOf("a").uid).toBe(20_001);
    await pool.retain(new Set(["a"]), async () => undefined);
    expect(fs.existsSync(path.join(directory, "20000"))).toBe(false);
  });

  it("keeps the user of a folder that could not be cleared", async () => {
    const pool = users(1);
    pool.userOf("a");
    await expect(
      pool.retain(new Set(), () => Promise.reject(new Error("busy"))),
    ).rejects.toThrow("busy");

    expect(() => pool.userOf("b")).toThrow(/is taken/);
  });

  it("ignores users outside its range in the index", () => {
    fs.writeFileSync(
      path.join(directory, "index.json"),
      JSON.stringify({ last: 0, users: { a: 0, b: 1001 } }),
    );
    expect(users().userOf("a").uid).toBe(20_000);
    expect(users().userOf("b").uid).toBe(20_001);
  });
});
