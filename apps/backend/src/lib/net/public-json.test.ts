import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const guard = vi.hoisted(() => ({ allowLoopback: false }));
vi.mock("./egress-guard", async (original) => {
  const actual = await original<typeof import("./egress-guard")>();
  return {
    ...actual,
    isPublicAddress: (address: string) =>
      (guard.allowLoopback && ["127.0.0.1", "::1"].includes(address)) ||
      actual.isPublicAddress(address),
  };
});
// The same request without TLS: no certificate to make for a test
vi.mock("node:https", async () => {
  const http = await import("node:http");
  return {
    request: (
      url: URL,
      ...rest: [import("node:http").RequestOptions, () => void]
    ) => http.request(new URL(url.href.replace("https:", "http:")), ...rest),
  };
});

import { isPublicAddress } from "./egress-guard";
import { fetchPublicJson } from "./public-json";

const LIMITS = { maxBytes: 200, timeoutMs: 300 };
let close: (() => void) | undefined;

async function serve(listener: RequestListener): Promise<URL> {
  const server = createServer(listener);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  close = () => {
    server.closeAllConnections();
    server.close();
  };
  return new URL(
    `https://localhost:${(server.address() as AddressInfo).port}/client.json`,
  );
}

beforeEach(() => {
  guard.allowLoopback = false;
});
afterEach(() => {
  close?.();
  close = undefined;
});

describe("public addresses", () => {
  it.each([
    "8.8.8.8",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
  ])("accepts %s", (address) => expect(isPublicAddress(address)).toBe(true));

  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.31.255.255",
    "192.168.1.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fe80::1",
    "fd00::1",
    "ff02::1",
    "2001:db8::1",
    "::ffff:10.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::a00:1",
    "2002:a00:1::",
    "not an address",
  ])("refuses %s", (address) => expect(isPublicAddress(address)).toBe(false));
});

describe("fetchPublicJson", () => {
  it("never connects to an address that is not public", async () => {
    const seen = vi.fn();
    const url = await serve((_req, res) => {
      seen();
      res.end("{}");
    });
    // By name, checked when it is resolved; and by address
    await expect(fetchPublicJson(url, LIMITS)).rejects.toThrow(
      "not on the public internet",
    );
    for (const host of [
      "127.0.0.1",
      "[::1]",
      "[::ffff:127.0.0.1]",
      "2130706433",
    ]) {
      await expect(
        fetchPublicJson(new URL(`https://${host}:${url.port}/`), LIMITS),
      ).rejects.toThrow("not on the public internet");
    }
    expect(seen).not.toHaveBeenCalled();
  });

  it("only reads https addresses", async () => {
    await expect(
      fetchPublicJson(new URL("http://example.com/a"), LIMITS),
    ).rejects.toThrow("https");
  });

  it("reads a document", async () => {
    guard.allowLoopback = true;
    const url = await serve((req, res) => {
      res.setHeader("cache-control", "max-age=60");
      res.end(JSON.stringify({ accept: req.headers.accept }));
    });
    await expect(fetchPublicJson(url, LIMITS)).resolves.toEqual({
      value: { accept: "application/json" },
      cacheControl: "max-age=60",
    });
  });

  it.each<[string, RequestListener, string]>([
    [
      "a redirect",
      (_req, res) => res.writeHead(302, { location: "/other" }).end(),
      "HTTP 302",
    ],
    ["another status", (_req, res) => res.writeHead(201).end("{}"), "HTTP 201"],
    ["a large answer", (_req, res) => res.end(" ".repeat(500)), "larger than"],
    ["something else", (_req, res) => res.end("<html>"), "not JSON"],
    ["silence", () => undefined, "aborted"],
  ])("refuses %s", async (_what, listener, message) => {
    guard.allowLoopback = true;
    await expect(
      fetchPublicJson(await serve(listener), LIMITS),
    ).rejects.toMatchObject({ message: expect.stringContaining(message) });
  });
});
