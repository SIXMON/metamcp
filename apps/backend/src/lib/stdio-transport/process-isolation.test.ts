import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type FileSystemView,
  landlockOptions,
  ProcessIsolation,
  processIsolation,
  readablePaths,
  secretPaths,
  userOptions,
} from "./process-isolation";
import { ServerUsers } from "./server-users";

const TREE: Record<string, string[]> = {
  "/": ["bin", "etc", "home", "run"],
  "/run": ["lock", "secrets"],
  "/etc": ["keys", "hosts"],
  "/etc/keys": ["ca.pem", "metamcp"],
};

const view: FileSystemView = {
  list: (directory) => {
    const names = TREE[directory];
    if (!names) throw new Error(`cannot list ${directory}`);
    return names;
  },
  resolve: (file) => {
    const target = file.replace(/^\/var\/run\//, "/run/");
    if (!["/run/secrets", "/etc/keys/metamcp"].includes(target)) {
      throw new Error("ENOENT");
    }
    return target;
  },
};

describe("files hidden from STDIO servers", () => {
  it("finds the mounted secrets and the files MetaMCP reads its keys from", () => {
    expect(
      secretPaths(
        {
          SECRETS_ENCRYPTION_KEY_FILE: " /etc/keys/metamcp ",
          OPENBAO_TOKEN_FILE: "/gone",
          SSL_CERT_FILE: "/etc/keys/ca.pem",
        },
        view,
      ),
    ).toEqual(["/run/secrets", "/etc/keys/metamcp"]);
  });

  it("grants everything next to them", () => {
    expect(readablePaths(["/run/secrets", "/etc/keys/metamcp"], view)).toEqual([
      "/bin",
      "/etc/keys/ca.pem",
      "/etc/hosts",
      "/home",
      "/run/lock",
    ]);
  });

  it("grants everything when there is nothing to hide", () => {
    expect(readablePaths([], view)).toEqual(["/"]);
  });
});

const program = { command: "sh", args: ["-c", "true"] };
const env = { PATH: "/bin:/usr/bin", TOKEN: "private" };

describe("starting a server in its own domain", () => {
  const launch = { ...program, env, cwd: "/" };
  const landlock = (run: () => string, enabled = true) =>
    new ProcessIsolation({ enabled, env: {}, run, view });

  it("goes through setpriv, once it was seen to work", () => {
    const run = vi.fn(() => "");
    const isolation = landlock(run);
    const wrapped = isolation.wrap(launch, "a");
    isolation.wrap(launch, "a");

    expect(run).toHaveBeenCalledTimes(1);
    expect(isolation.method).toBe("landlock");
    expect(wrapped.command).toBe("/usr/bin/setpriv");
    expect(wrapped.args.slice(-4)).toEqual(["--", "sh", "-c", "true"]);
    expect(wrapped.args).toContain("path-beneath:read-file:/run/lock");
    expect(wrapped.args).not.toContain("path-beneath:read-file:/run/secrets");
    expect(wrapped).toMatchObject({ env, cwd: "/" });
  });

  it("starts the server as before where it is not supported or turned off", () => {
    const unsupported = landlock(() => {
      throw new Error("Function not implemented");
    });
    expect(unsupported.wrap(launch, "a")).toEqual(launch);
    expect(unsupported.failure).toContain("Function not implemented");

    const run = vi.fn(() => "");
    expect(landlock(run, false).wrap(launch, "a")).toEqual(launch);
    expect(run).not.toHaveBeenCalled();
  });

  it("leaves a missing command to spawn, which names it in its error", () => {
    const missing = { command: "no-such-command", args: [], env, cwd: "/" };
    expect(landlock(() => "").wrap(missing, "a")).toEqual(missing);
  });

  it("loads the libraries a server names once it is confined, not before", () => {
    const wrapped = landlock(() => "").wrap(
      { ...launch, env: { ...env, LD_PRELOAD: "/tmp/x.so" } },
      "a",
    );
    expect(wrapped.env).toEqual(env);
    expect(wrapped.args.slice(-6)).toEqual([
      ...["--", "/usr/bin/env", "LD_PRELOAD=/tmp/x.so"],
      ...["sh", "-c", "true"],
    ]);
  });
});

describe("starting a server as its own user", () => {
  let directory: string;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "isolation-"));
  });
  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  const separate = (run: (args: string[]) => string = () => "") =>
    new ProcessIsolation({
      enabled: true,
      env: { HOME: "/metamcp" },
      run,
      view,
      users: new ServerUsers({ directory, chown: () => undefined }),
    });

  it("drops every privilege, and starts it in a home of its own", () => {
    const isolation = separate();
    const wrapped = isolation.wrap(
      { ...program, env: { ...env, HOME: "/metamcp" } },
      "a",
    );
    expect(wrapped.args).toEqual([
      ...userOptions(20_000),
      "--",
      program.command,
      ...program.args,
    ]);
    expect(wrapped.args).toEqual(
      expect.arrayContaining([
        ...["--reuid=20000", "--regid=20000", "--no-new-privs"],
        ...["--inh-caps=-all", "--ambient-caps=-all"],
      ]),
    );
    const home = path.join(directory, "20000");
    expect(wrapped).toMatchObject({ cwd: home, env: { ...env, HOME: home } });

    expect(isolation.wrap({ ...program, env }, "b").args).toContain(
      "--reuid=20001",
    );
  });

  it("keeps the home and the folder the server was given", () => {
    const launch = { ...program, env: { ...env, HOME: "/data" }, cwd: "/" };
    expect(separate().wrap(launch, "a")).toMatchObject({
      env: { HOME: "/data" },
      cwd: "/",
    });
  });

  it("never starts a program with the privileges of MetaMCP", () => {
    const refused = separate(() => {
      throw new Error("setresuid failed");
    });
    expect(() => refused.wrap({ ...program, env }, "a")).toThrow(
      "setresuid failed",
    );
    const missing = { command: "no-such-command", args: [], env };
    expect(() => separate().wrap(missing, "a")).toThrow(
      "spawn no-such-command ENOENT",
    );
  });
});

// Needs Linux 5.19 with Landlock and util-linux 2.41 (the Docker image)
describe.runIf(processIsolation.method === "landlock")("on this kernel", () => {
  const start = (command: string, args: string[], env = {}) =>
    spawn(command, args, { env: { PATH: "/usr/bin:/bin", ...env } });

  it("keeps a server out of the environment of the others", async () => {
    const neighbour = start("sleep", ["30"], { TOKEN: "private" });
    try {
      await once(neighbour, "spawn");
      const read = `tr '\\0' '\\n' < /proc/${neighbour.pid}/environ | grep -c TOKEN=`;
      const output = async (command: string, args: string[]) => {
        const child = start(command, args);
        let text = "";
        child.stdout.on("data", (chunk) => (text += chunk));
        await once(child, "close");
        return text.trim();
      };
      expect(await output("sh", ["-c", read])).toBe("1");
      expect(
        await output("/usr/bin/setpriv", [
          ...landlockOptions(["/"]),
          "--",
          "sh",
          "-c",
          read,
        ]),
      ).toBe("0");
    } finally {
      neighbour.kill();
    }
  });
});
