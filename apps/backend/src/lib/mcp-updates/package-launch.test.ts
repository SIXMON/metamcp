import { describe, expect, it } from "vitest";

import { parseServerLaunch } from "./package-launch";

const parse = (line: string, env: Record<string, string> = {}) => {
  const [command, ...args] = line.split(" ");
  return parseServerLaunch({ type: "STDIO", command, args, env });
};
const pinned = (line: string, version: string) => {
  const launch = parse(line);
  if (!launch.tracked) throw new Error(launch.reason);
  return launch.withVersion(version).join(" ");
};

describe("npm launchers", () => {
  it.each([
    ["npx -y @scope/mcp", "@scope/mcp", "none", null],
    ["npx some-mcp@1.2.3 --port 80", "some-mcp", "exact", "1.2.3"],
    ["npx -y some-mcp@latest", "some-mcp", "tag", null],
    ["npx -y some-mcp@^1.2", "some-mcp", "range", null],
    [
      "/usr/local/bin/npx -y some-mcp@1.0.0-rc.1",
      "some-mcp",
      "exact",
      "1.0.0-rc.1",
    ],
    ["npx --package=@s/pkg@2.0.0 -- bin arg", "@s/pkg", "exact", "2.0.0"],
    ["npx -y -p @s/pkg@2.0.0 bin arg", "@s/pkg", "exact", "2.0.0"],
    ["npm exec -y -- some-mcp@1.2.3", "some-mcp", "exact", "1.2.3"],
    ["pnpm dlx some-mcp@1.2.3", "some-mcp", "exact", "1.2.3"],
    ["bunx some-mcp@1.2.3", "some-mcp", "exact", "1.2.3"],
  ])("reads %s", (line, name, pin, version) => {
    expect(parse(line)).toMatchObject({
      tracked: true,
      registry: "npm",
      name,
      pin,
      version,
    });
  });

  it("changes nothing but the version", () => {
    expect(pinned("npx -y @s/mcp --key some-mcp@1", "2.0.0")).toBe(
      "npx -y @s/mcp@2.0.0 --key some-mcp@1".slice(4),
    );
    expect(pinned("npx --package=@s/pkg@1.0.0 -- bin a", "2.0.0")).toBe(
      "--package=@s/pkg@2.0.0 -- bin a",
    );
    expect(pinned("npm exec -y -- mcp@latest x", "2.0.0")).toBe(
      "exec -y -- mcp@2.0.0 x",
    );
  });
});

describe("PyPI launchers", () => {
  it.each([
    ["uvx mcp-server-fetch", "mcp-server-fetch", "none", null],
    ["uvx mcp-server-fetch@latest", "mcp-server-fetch", "tag", null],
    ["uvx mcp-server-fetch@2025.4.7", "mcp-server-fetch", "exact", "2025.4.7"],
    ["uvx mcp-server-fetch==2025.4.7", "mcp-server-fetch", "exact", "2025.4.7"],
    ["uvx --from pkg[cli]==1.2 tool arg", "pkg", "exact", "1.2"],
    ["uvx --python 3.12 --with httpx pkg>=1.2,<2", "pkg", "range", null],
    ["uvx --from=pkg==1.* tool", "pkg", "range", null],
    ["uv tool run pkg==1.2", "pkg", "exact", "1.2"],
    ["pipx run --spec pkg==1.2 tool", "pkg", "exact", "1.2"],
  ])("reads %s", (line, name, pin, version) => {
    expect(parse(line)).toMatchObject({
      tracked: true,
      registry: "pypi",
      name,
      pin,
      version,
    });
  });

  it("stays fast on a range that is not one", () => {
    const started = performance.now();
    for (const part of ["=0!", " !0", "  "]) {
      parseServerLaunch({
        type: "STDIO",
        command: "uvx",
        args: [`pkg!0${part.repeat(2000)};`],
      });
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("reads ranges written with spaces", () => {
    const launch = (spec: string) =>
      parseServerLaunch({ type: "STDIO", command: "uvx", args: [spec] });
    for (const spec of ["pkg >= 1.2 , < 2", "pkg~=1.4", "pkg!=1.0,>=0.9"]) {
      expect(launch(spec)).toMatchObject({ name: "pkg", pin: "range" });
    }
    expect(launch("pkg>=x")).toMatchObject({ tracked: false });
  });

  it("keeps extras and the way the version is written", () => {
    expect(pinned("uvx --from pkg[cli]==1.2 tool", "1.3")).toBe(
      "--from pkg[cli]==1.3 tool",
    );
    expect(pinned("uvx pkg@1.2 -v", "1.3")).toBe("pkg@1.3 -v");
    expect(pinned("uvx pkg>=1", "1.3")).toBe("pkg==1.3");
    expect(pinned("uvx pkg", "1.3")).toBe("pkg==1.3");
  });
});

describe("what is not tracked", () => {
  it.each([
    ["node server.js", "command"],
    ["docker run -i --rm mcp/fetch", "container"],
    ["npx -y github:user/repo", "not_from_registry"],
    ["npx -y user/repo", "not_from_registry"],
    ["npx -y ./local", "not_from_registry"],
    ["npx -y mcp@npm:other@1", "not_from_registry"],
    ["uvx --from git+https://example.com/x.git tool", "not_from_registry"],
    ["npx --registry https://npm.example.com mcp", "custom_registry"],
    ["npx --@s:registry=https://npm.example.com @s/mcp", "custom_registry"],
    ["uvx --index-url https://pypi.example.com/simple mcp", "custom_registry"],
    // An unknown option may take the next argument as its value
    ["npx --unknown mcp other", "command"],
    ["npx -c mcp", "command"],
    ["npx -p one -p two bin", "command"],
    ["npx", "command"],
    ["uvx --directory /srv mcp", "command"],
    ["uv run server.py", "command"],
  ])("%s", (line, reason) => {
    expect(parse(line)).toEqual({ tracked: false, reason });
  });

  it("servers whose environment selects a registry", () => {
    for (const name of [
      "NPM_CONFIG_REGISTRY",
      "npm_config_@s:registry",
      "UV_INDEX_URL",
      "UV_DEFAULT_INDEX",
      "PIP_EXTRA_INDEX_URL",
    ]) {
      expect(parse("npx -y mcp", { [name]: "https://r.example.com" })).toEqual({
        tracked: false,
        reason: "custom_registry",
      });
    }
    expect(parse("npx -y mcp", { MY_INDEX_URL: "x" }).tracked).toBe(true);
  });

  it("hosted servers", () => {
    expect(parseServerLaunch({ type: "SSE", command: null, args: [] })).toEqual(
      { tracked: false, reason: "remote" },
    );
  });
});
