import { spawn } from "node:child_process";
import { once } from "node:events";

import { describe, expect, it, vi } from "vitest";

import {
  type FileSystemView,
  landlockOptions,
  ProcessIsolation,
  processIsolation,
  readablePaths,
  secretPaths,
} from "./process-isolation";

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

describe("starting a server in its own domain", () => {
  const context = { path: "/bin:/usr/bin", cwd: "/" };
  const launch = { command: "sh", args: ["-c", "true"] };

  it("goes through setpriv, once it was seen to work", () => {
    const run = vi.fn();
    const isolation = new ProcessIsolation({
      enabled: true,
      env: {},
      run,
      view,
    });
    const wrapped = isolation.wrap(launch, context);
    isolation.wrap(launch, context);

    expect(run).toHaveBeenCalledTimes(1);
    expect(wrapped.command).toBe("/usr/bin/setpriv");
    expect(wrapped.args.slice(-4)).toEqual(["--", "sh", "-c", "true"]);
    expect(wrapped.args).toContain("path-beneath:read-file:/run/lock");
    expect(wrapped.args).not.toContain("path-beneath:read-file:/run/secrets");
  });

  it("starts the server as before where it is not supported or turned off", () => {
    const failing = vi.fn(() => {
      throw new Error("Function not implemented");
    });
    const unsupported = new ProcessIsolation({
      enabled: true,
      env: {},
      run: failing,
      view,
    });
    expect(unsupported.wrap(launch, context)).toEqual(launch);
    expect(unsupported.failure).toContain("Function not implemented");

    const run = vi.fn();
    const disabled = new ProcessIsolation({
      enabled: false,
      env: {},
      run,
      view,
    });
    expect(disabled.wrap(launch, context)).toEqual(launch);
    expect(run).not.toHaveBeenCalled();
  });

  it("leaves a missing command to spawn, which names it in its error", () => {
    const isolation = new ProcessIsolation({
      enabled: true,
      env: {},
      run: vi.fn(),
      view,
    });
    const missing = { command: "no-such-command", args: [] };
    expect(isolation.wrap(missing, context)).toEqual(missing);
  });
});

// Needs Linux 5.19 with Landlock and util-linux 2.41 (the Docker image)
describe.runIf(processIsolation.isAvailable())("on this kernel", () => {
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
