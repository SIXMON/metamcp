import { afterEach, describe, expect, it, vi } from "vitest";

import {
  assertEgressAllowed,
  EgressBlockedError,
  guardedFetch,
  isBlockedAddress,
} from "./egress-guard";

describe("egress guard", () => {
  afterEach(() => {
    delete process.env.ALLOW_LINK_LOCAL_EGRESS;
    vi.unstubAllGlobals();
  });

  it("blocks link-local and cloud metadata addresses", () => {
    expect(isBlockedAddress("169.254.169.254")).toBe(true);
    expect(isBlockedAddress("::ffff:169.254.169.254")).toBe(true);
    expect(isBlockedAddress("fd00:ec2::254")).toBe(true);
    expect(isBlockedAddress("fe80::1")).toBe(true);
    expect(isBlockedAddress("100.100.100.200")).toBe(true);
    expect(isBlockedAddress("0.0.0.0")).toBe(true);
  });

  it("sees through the IPv6 forms of an IPv4 address", () => {
    for (const address of [
      "::ffff:a9fe:a9fe",
      "0:0:0:0:0:ffff:169.254.169.254",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b::169.254.169.254",
      "2002:a9fe:a9fe::1",
      "fe80::1%en0",
    ]) {
      expect(isBlockedAddress(address), address).toBe(true);
    }
    expect(isBlockedAddress("64:ff9b::5db8:d822")).toBe(false);
    expect(isBlockedAddress("::ffff:10.0.0.5")).toBe(false);
  });

  it("keeps private networks and public hosts reachable", () => {
    for (const address of [
      "10.0.0.5",
      "192.168.1.10",
      "172.17.0.1",
      "127.0.0.1",
      "::1",
      "fd12:3456::1",
      "93.184.216.34",
    ]) {
      expect(isBlockedAddress(address)).toBe(false);
    }
  });

  it("checks literal hosts and resolved names", async () => {
    await expect(
      assertEgressAllowed("http://169.254.169.254/latest/meta-data/"),
    ).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(
      assertEgressAllowed("http://[fd00:ec2::254]/latest"),
    ).rejects.toBeInstanceOf(EgressBlockedError);
    await expect(
      assertEgressAllowed("http://localhost:3000/mcp"),
    ).resolves.toBeUndefined();
  });

  it("can be disabled", async () => {
    process.env.ALLOW_LINK_LOCAL_EGRESS = "true";
    await expect(
      assertEgressAllowed("http://169.254.169.254/"),
    ).resolves.toBeUndefined();
  });

  describe("redirects", () => {
    const answers = (...responses: Response[]) => {
      const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => {
        const response = responses.shift();
        if (!response) throw new Error("unexpected request");
        return response;
      });
      vi.stubGlobal("fetch", fetchMock);
      return fetchMock;
    };
    const redirect = (status: number, location: string) =>
      new Response(null, { status, headers: { location } });

    it("refuses one that leads to a metadata address", async () => {
      const fetchMock = answers(
        redirect(307, "http://169.254.169.254/latest/meta-data/"),
      );
      await expect(
        guardedFetch("http://127.0.0.1:3000/mcp", { method: "POST" }),
      ).rejects.toBeInstanceOf(EgressBlockedError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("follows the others, with the body when the status asks for it", async () => {
      const fetchMock = answers(redirect(308, "/mcp/"), new Response("ok"));
      const response = await guardedFetch("http://127.0.0.1:3000/mcp", {
        method: "POST",
        headers: { Authorization: "Bearer t" },
        body: "{}",
      });
      expect(await response.text()).toBe("ok");
      const [url, init] = fetchMock.mock.calls[1];
      expect(String(url)).toBe("http://127.0.0.1:3000/mcp/");
      expect(init).toMatchObject({ method: "POST", body: "{}" });
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer t");
    });

    it("does not send credentials to another origin", async () => {
      const fetchMock = answers(
        redirect(302, "http://127.0.0.2/login"),
        new Response("ok"),
      );
      await guardedFetch("http://127.0.0.1:3000/mcp", {
        method: "POST",
        headers: { Authorization: "Bearer t" },
        body: "{}",
      });
      const init = fetchMock.mock.calls[1][1];
      expect(init?.method).toBe("GET");
      expect(init?.body).toBeUndefined();
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
    });

    it("gives up on a loop", async () => {
      answers(
        ...Array.from({ length: 10 }, () => redirect(302, "http://127.0.0.1/")),
      );
      await expect(guardedFetch("http://127.0.0.1/")).rejects.toThrow(
        "Too many redirects",
      );
    });
  });
});
