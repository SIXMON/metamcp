import type { TemplateConfig } from "@repo/zod-types";
import { describe, expect, it } from "vitest";

import {
  changedFields,
  completeVariables,
  deriveTemplate,
  extractValues,
  renderTemplate,
  TemplateError,
} from "./template-config";

const config = (changes: Partial<TemplateConfig> = {}): TemplateConfig => ({
  type: "STDIO",
  command: "npx",
  args: [],
  env: {},
  url: null,
  bearerToken: null,
  headers: {},
  forward_headers: {},
  ...changes,
});
const http = (changes: Partial<TemplateConfig> = {}): TemplateConfig =>
  config({ type: "STREAMABLE_HTTP", command: null, ...changes });
const template = (
  changes: Partial<TemplateConfig>,
  optional: string[] = [],
) => {
  const whole = config(changes);
  return {
    ...whole,
    variables: completeVariables(whole, []).map((variable) => ({
      ...variable,
      optional: optional.includes(variable.name),
    })),
  };
};

const grafana = (url: string, token: string, version = "1.2.0") =>
  config({
    command: "uvx",
    args: [`mcp-grafana==${version}`, "-t", "stdio"],
    env: { GRAFANA_URL: url, GRAFANA_SERVICE_ACCOUNT_TOKEN: token },
  });

describe("renderTemplate", () => {
  it("fills every part of a configuration", () => {
    const rendered = renderTemplate(
      template({
        args: ["pkg", "--url={{ URL }}"],
        env: { TOKEN: "{{TOKEN}}", LEVEL: "info" },
      }),
      { URL: "https://a.example", TOKEN: "s3cret", OTHER: "ignored" },
    );
    expect(rendered).toEqual({
      ok: true,
      config: config({
        args: ["pkg", "--url=https://a.example"],
        env: { TOKEN: "s3cret", LEVEL: "info" },
      }),
    });
  });

  it("keeps a value in one argument, and does not read values in values", () => {
    const rendered = renderTemplate(
      template({ args: ["pkg", "{{A}}", "{{B}}"] }),
      { A: "one two' --flag", B: "{{A}} $& $1" },
    );
    expect(rendered.ok && rendered.config.args).toEqual([
      "pkg",
      "one two' --flag",
      "{{A}} $& $1",
    ]);
  });

  it("names the values that are missing", () => {
    expect(
      renderTemplate(template({ env: { A: "{{A}}", B: "{{B}}" } }), {
        A: "x",
        B: "  ",
      }),
    ).toMatchObject({ ok: false, missing: ["B"] });
    // Not something an object happens to have
    expect(
      renderTemplate(template({ env: { A: "{{constructor}}" } }), {}),
    ).toMatchObject({ ok: false, missing: ["constructor"] });
  });

  it("leaves out what an optional value left empty was for", () => {
    const rendered = renderTemplate(
      template(
        {
          args: ["pkg", "--org={{ORG}}", "--name={{NAME}}-{{ORG}}"],
          env: { ORG: "{{ORG}}" },
        },
        ["ORG"],
      ),
      { NAME: "n" },
    );
    expect(rendered.ok && rendered.config).toMatchObject({
      args: ["pkg", "--name=n-"],
      env: {},
    });
  });

  it("only keeps what the type of server has, with a valid address", () => {
    const hosted = template({
      type: "STREAMABLE_HTTP",
      command: "leftover",
      args: ["leftover"],
      url: "https://{{HOST}}/mcp",
      bearerToken: "{{TOKEN}}",
      headers: { "X-Org": "1" },
    });
    expect(
      renderTemplate(hosted, { HOST: "a.example", TOKEN: "t" }),
    ).toMatchObject({
      ok: true,
      config: {
        command: null,
        args: [],
        url: "https://a.example/mcp",
        bearerToken: "t",
        headers: { "X-Org": "1" },
      },
    });
    expect(
      renderTemplate(template({ type: "SSE", url: "{{URL}}" }), {
        URL: "file:///etc/passwd",
      }),
    ).toMatchObject({ ok: false, missing: [] });
  });
});

describe("deriveTemplate", () => {
  it("asks for what differs and for credentials, on the newest version", () => {
    const servers = [
      grafana("https://a.example", "token-a", "1.2.0"),
      grafana("https://b.example", "token-b", "1.10.0"),
    ];
    const derived = deriveTemplate(servers);
    expect(derived).toMatchObject({
      command: "uvx",
      args: ["mcp-grafana==1.10.0", "-t", "stdio"],
      env: {
        GRAFANA_URL: "{{GRAFANA_URL}}",
        GRAFANA_SERVICE_ACCOUNT_TOKEN: "{{GRAFANA_SERVICE_ACCOUNT_TOKEN}}",
      },
      variables: [
        { name: "GRAFANA_URL", secret: false, optional: false },
        { name: "GRAFANA_SERVICE_ACCOUNT_TOKEN", secret: true },
      ],
    });
    // Each server finds itself again, but for the version
    const [first, second] = servers.map((server) => {
      const rendered = renderTemplate(derived, extractValues(derived, server));
      return rendered.ok ? changedFields(server, rendered.config) : null;
    });
    expect(first).toEqual(["args"]);
    expect(second).toEqual([]);
  });

  it("never writes a credential in the template, even a shared one", () => {
    const shared = config({
      args: ["pkg", "--api-key", "k", "--token=t", "postgres://u:p@h/db"],
      env: { DB_PASSWORD: "p", HOST_TOKEN: "${HOST_TOKEN}", LEVEL: "info" },
    });
    const derived = deriveTemplate([shared, structuredClone(shared)]);
    expect(derived.args).toEqual([
      "pkg",
      "--api-key",
      "{{API_KEY}}",
      "--token={{TOKEN}}",
      "{{ARG_5}}",
    ]);
    expect(derived.env).toEqual({
      DB_PASSWORD: "{{DB_PASSWORD}}",
      // The name of a variable of the host, not a credential
      HOST_TOKEN: "${HOST_TOKEN}",
      LEVEL: "info",
    });
    expect(derived.variables.every(({ secret }) => secret)).toBe(true);
    expect(extractValues(derived, shared)).toEqual({
      API_KEY: "k",
      TOKEN: "t",
      ARG_5: "postgres://u:p@h/db",
      DB_PASSWORD: "p",
    });
  });

  it("makes what only some servers have optional", () => {
    const servers = [
      http({ url: "https://a.example/mcp", headers: { "X-Org": "1" } }),
      http({ url: "https://b.example/mcp", bearerToken: "t" }),
    ];
    const derived = deriveTemplate(servers);
    expect(derived.variables).toMatchObject([
      { name: "URL", optional: false },
      { name: "TOKEN", optional: true, secret: true },
      { name: "X_ORG", optional: true },
    ]);
    for (const server of servers) {
      const rendered = renderTemplate(derived, extractValues(derived, server));
      expect(rendered).toEqual({ ok: true, config: server });
    }
  });

  it("asks for the address of a single server", () => {
    expect(
      deriveTemplate([grafana("https://a.example", "t")]).variables.map(
        ({ name }) => name,
      ),
    ).toEqual(["GRAFANA_URL", "GRAFANA_SERVICE_ACCOUNT_TOKEN"]);
  });

  it("gives other names to other values", () => {
    const derived = deriveTemplate([
      config({ args: ["pkg", "--url=https://a"], env: { URL: "https://b" } }),
      config({ args: ["pkg", "--url=https://c"], env: { URL: "https://d" } }),
      config({ args: ["pkg", "--url=https://e"], env: { URL: "https://f" } }),
    ]);
    expect(derived.args[1]).toBe("--url={{URL}}");
    expect(derived.env.URL).toBe("{{URL_2}}");
  });

  it.each([
    [
      "another command",
      [config({ command: "npx" }), config({ command: "uvx" })],
    ],
    [
      "another package",
      [config({ args: ["-y", "a"] }), config({ args: ["-y", "b"] })],
    ],
    [
      "other arguments",
      [config({ args: ["-y", "a"] }), config({ args: ["-y", "a", "--x"] })],
    ],
    ["its own placeholders", [config({ env: { A: "{{B}}" } })]],
  ])("refuses servers with %s", (_case, servers) => {
    expect(() => deriveTemplate(servers)).toThrow(TemplateError);
  });
});

describe("extractValues", () => {
  it("finds several values in one text", () => {
    const pattern = template({
      env: { DSN: "pg://{{USER}}:{{PW}}@{{HOST}}/x" },
    });
    expect(
      extractValues(pattern, config({ env: { DSN: "pg://u:p:w@h/x" } })),
    ).toEqual({ USER: "u", PW: "p:w", HOST: "h" });
    expect(
      extractValues(pattern, config({ env: { DSN: "pg://u:p@h/y" } })),
    ).toEqual({});
  });

  it("stays fast on a text that does not match", () => {
    const pattern = template({
      env: { A: `${"{{A}}x{{B}}x".repeat(20)}y` },
    });
    const started = performance.now();
    extractValues(pattern, config({ env: { A: "x".repeat(20_000) } }));
    expect(performance.now() - started).toBeLessThan(200);
  });
});
