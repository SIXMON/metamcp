import type express from "express";
import { describe, expect, it, vi } from "vitest";

import {
  forgetProxySession,
  isProxySessionOfNamespace,
  recordProxySessionOwner,
  requireProxySessionOwner,
} from "./proxy-session-owners";

function send(options: { user: string; header?: string; query?: string }) {
  const res = { status: vi.fn().mockReturnThis(), end: vi.fn() };
  const next = vi.fn();
  requireProxySessionOwner(
    {
      user: { id: options.user },
      headers: options.header ? { "mcp-session-id": options.header } : {},
      query: options.query ? { sessionId: options.query } : {},
    } as unknown as express.Request,
    res as unknown as express.Response,
    next,
  );
  return next.mock.calls.length > 0 ? 200 : res.status.mock.calls[0][0];
}

describe("inspector sessions", () => {
  it("only answer to the user who opened them", () => {
    recordProxySessionOwner("alice-session", "alice");
    recordProxySessionOwner("bob-session", "bob");

    expect(send({ user: "alice", header: "alice-session" })).toBe(200);
    expect(send({ user: "alice", query: "alice-session" })).toBe(200);
    expect(send({ user: "alice", header: "bob-session" })).toBe(404);
    expect(send({ user: "alice" })).toBe(200);
    // Own session in the header, someone else's in the query string
    expect(
      send({ user: "alice", header: "alice-session", query: "bob-session" }),
    ).toBe(400);

    forgetProxySession("alice-session");
    expect(send({ user: "alice", header: "alice-session" })).toBe(404);
  });

  it("belong to one namespace", () => {
    recordProxySessionOwner("s", "alice", undefined, "ABC");
    expect(isProxySessionOfNamespace("s", "abc")).toBe(true);
    expect(isProxySessionOfNamespace("s", "def")).toBe(false);
    expect(isProxySessionOfNamespace("unknown", "abc")).toBe(false);
  });
});
