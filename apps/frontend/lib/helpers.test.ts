import { McpServerTypeEnum } from "@repo/zod-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { errorMessage } from "./error-message";
import { optionalNumber } from "./form-numbers";
import { relativeTime } from "./relative-time";
import { serverToConfig } from "./server-export";
import { splitVersionChange } from "./server-versions";

describe("optionalNumber", () => {
  it("reads an emptied field as not set", () => {
    expect(optionalNumber("")).toBeUndefined();
    expect(optionalNumber("0")).toBe(0);
    expect(optionalNumber("12")).toBe(12);
  });
});

describe("errorMessage", () => {
  it("keeps the first of a list of problems", () => {
    const issues = [
      { path: ["tools", 0, "name"], message: "Required" },
      { path: [], message: "Other" },
    ];
    expect(errorMessage({ issues })).toBe("tools.0.name: Required (+1)");
  });

  it("falls back to the message, then to the value", () => {
    expect(errorMessage(new Error("Connection closed"))).toBe(
      "Connection closed",
    );
    expect(errorMessage("refused")).toBe("refused");
  });
});

describe("relativeTime", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("speaks the language of the interface", () => {
    expect(relativeTime("2026-12-22T12:00:00Z", "en")).toBe("yesterday");
    expect(relativeTime("2026-12-20T12:00:00Z", "fr")).toBe("il y a 3 jours");
    expect(relativeTime("2026-12-23T11:59:50Z", "en")).toBe("now");
  });
});

describe("splitVersionChange", () => {
  it("splits at the first number that changes", () => {
    expect(splitVersionChange("1.4.2", "1.5.0")).toEqual(["1.", "5.0"]);
    expect(splitVersionChange("1.4.2", "1.4.12")).toEqual(["1.4.", "12"]);
    expect(splitVersionChange(null, "2.0.0")).toEqual(["", "2.0.0"]);
    expect(splitVersionChange("2.0.0", "2.0.0")).toEqual(["2.0.0", ""]);
    expect(splitVersionChange("2d4c236", "2d4c".repeat(10))).toEqual([
      "",
      "2d4c2d4",
    ]);
  });
});

describe("serverToConfig", () => {
  const server = {
    uuid: "1",
    name: "memory",
    description: null,
    command: "npx",
    args: ["-y", "pkg"],
    env: {},
    url: "https://mcp.example.com",
    created_at: "",
    bearerToken: "token",
    headers: {},
    forward_headers: { "X-User": "X-User" },
    user_id: null,
  };

  it("exports what applies to the type of the server, without empty fields", () => {
    expect(
      serverToConfig({ ...server, type: McpServerTypeEnum.enum.STDIO }),
    ).toEqual({ type: "STDIO", command: "npx", args: ["-y", "pkg"] });
    expect(
      serverToConfig({
        ...server,
        type: McpServerTypeEnum.enum.STREAMABLE_HTTP,
      }),
    ).toEqual({
      type: "STREAMABLE_HTTP",
      url: "https://mcp.example.com",
      bearerToken: "token",
      forward_headers: { "X-User": "X-User" },
    });
  });
});
