import type { McpServer, TemplateConfig } from "@repo/zod-types";
import { describe, expect, it } from "vitest";

import {
  formatArgs,
  formatForwardHeaders,
  parseArgs,
  parseForwardHeaders,
} from "./server-config-text";
import {
  EMPTY_TEMPLATE,
  recipeLines,
  similarServers,
  splitPlaceholders,
  toConfig,
  toInput,
  toText,
} from "./server-templates";
import type { ServerVersion } from "./server-versions";

const config: TemplateConfig = {
  type: "STDIO",
  command: "uvx",
  args: ["mcp-grafana==1.0.0", "--url={{GRAFANA_URL}}", "two words"],
  env: { TOKEN: "{{TOKEN}}", LEVEL: "a=b" },
  url: null,
  bearerToken: null,
  headers: {},
  forward_headers: {},
};

describe("the text of a template", () => {
  it("gives the same template again", () => {
    const text = toText({ ...config, name: "Grafana", description: null });
    expect(text.args).toBe(
      "mcp-grafana==1.0.0 --url={{GRAFANA_URL}} 'two words'",
    );
    expect(toConfig(text)).toEqual(config);
    const args = ["{{A}} b", "{", "x{{B}}'y"];
    expect(parseArgs(formatArgs(args))).toEqual(args);
    const headers = { "X-A": "X-A", "X-B": "X-C" };
    expect(parseForwardHeaders(formatForwardHeaders(headers))).toEqual(headers);
  });

  it("leaves out the fields of the other types of server", () => {
    expect(
      toConfig({
        ...EMPTY_TEMPLATE,
        type: "SSE",
        command: "npx",
        env: "A={{A}}",
        url: " https://{{HOST}}/sse ",
      }),
    ).toMatchObject({
      command: null,
      env: {},
      url: "https://{{HOST}}/sse",
      bearerToken: null,
    });
  });

  it("describes the values it asks for, and only those", () => {
    const text = toText({ ...config, name: " Grafana ", description: "" });
    const input = toInput(
      text,
      new Map(
        ["GRAFANA_URL", "GONE"].map((name) => [
          name,
          { name, description: "Address", secret: false, optional: true },
        ]),
      ),
    );
    expect(input).toMatchObject({ name: "Grafana", description: null });
    expect(input.variables).toEqual([
      {
        name: "GRAFANA_URL",
        description: "Address",
        secret: false,
        optional: true,
      },
      { name: "TOKEN", description: "", secret: true, optional: false },
    ]);
  });
});

it("shows what a template starts, with its values apart", () => {
  const lines = recipeLines(config);
  expect(lines).toEqual([
    "uvx mcp-grafana==1.0.0 --url={{GRAFANA_URL}} 'two words'",
    "TOKEN={{TOKEN}}",
    "LEVEL=a=b",
  ]);
  expect(splitPlaceholders(`${lines[1]}/{{ B }}{{not one}}`)).toEqual([
    { text: "TOKEN=", isValue: false },
    { text: "TOKEN", isValue: true },
    { text: "/", isValue: false },
    { text: "B", isValue: true },
    { text: "{{not one}}", isValue: false },
  ]);
});

it("finds the servers that run the same thing", () => {
  const server = (uuid: string, changes: Partial<McpServer> = {}) =>
    ({
      uuid,
      name: uuid,
      command: "uvx",
      args: ["x"],
      user_id: "me",
      access: { level: "manage", reason: "owner" },
      template: null,
      ...changes,
    }) as McpServer;
  const servers = [
    server("a"),
    server("b"),
    server("follows", { template: { uuid: "t" } as McpServer["template"] }),
    server("longer", { args: ["x", "y"] }),
    server("theirs", { user_id: "other" }),
    server("read", {
      access: { level: "use", reason: "share" } as McpServer["access"],
    }),
    server("alone"),
  ];
  const versions = servers.map(({ uuid }) => ({
    serverUuid: uuid,
    packageName: uuid === "alone" ? "other" : "mcp-grafana",
  })) as ServerVersion[];
  expect(
    similarServers(servers, versions).map((group) => [
      group.packageName,
      group.servers.map(({ uuid }) => uuid),
    ]),
  ).toEqual([["mcp-grafana", ["a", "b"]]]);
});
