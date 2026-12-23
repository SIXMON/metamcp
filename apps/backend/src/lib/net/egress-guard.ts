import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * Outbound requests to addresses configured by users (MCP server URLs,
 * upstream OAuth endpoints) must not reach the cloud instance metadata
 * services: from there, an editor could obtain the credentials of the host
 * MetaMCP runs on. Private networks stay reachable (internal MCP servers are
 * a normal use); link-local addresses and the known metadata endpoints are
 * refused. ALLOW_LINK_LOCAL_EGRESS=true lifts the restriction.
 *
 * Every redirect is checked like the first address. The check resolves the
 * host name before the request; it is a safeguard, not a full SSRF firewall
 * (restrict egress at the network level for that).
 */

const blocked = new BlockList();
blocked.addSubnet("169.254.0.0", 16, "ipv4"); // link-local, AWS/GCP/Azure/OCI metadata
blocked.addSubnet("0.0.0.0", 8, "ipv4"); // "this host"
blocked.addAddress("100.100.100.200", "ipv4"); // Alibaba Cloud metadata
blocked.addSubnet("fe80::", 10, "ipv6"); // link-local
blocked.addAddress("fd00:ec2::254", "ipv6"); // AWS metadata over IPv6

export class EgressBlockedError extends Error {
  constructor(host: string) {
    super(
      `Connections to ${host} are not allowed: it is a link-local or cloud metadata address.`,
    );
    this.name = "EgressBlockedError";
  }
}

/** The 16-bit groups of an IPv6 address, without its zone. */
function ipv6Groups(address: string): number[] {
  // URL spells every IPv6 form the same way: hexadecimal groups only
  const canonical = new URL(`http://[${address.split("%")[0]}]`).hostname;
  const [head, tail] = canonical.slice(1, -1).split("::");
  const parse = (part: string | undefined) =>
    part ? part.split(":").map((group) => parseInt(group, 16)) : [];
  const start = parse(head);
  if (tail === undefined) return start;
  const end = parse(tail);
  return [
    ...start,
    ...new Array<number>(8 - start.length - end.length).fill(0),
    ...end,
  ];
}

/**
 * The IPv4 address an IPv6 one leads to: IPv4-mapped (::ffff:0:0/96), NAT64
 * (64:ff9b::/96) or 6to4 (2002::/16).
 */
function embeddedIpv4(groups: number[]): string | undefined {
  const dotted = (high: number, low: number) =>
    [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");
  const prefix = groups
    .slice(0, 6)
    .map((group) => group.toString(16))
    .join(":");
  if (prefix === "0:0:0:0:0:ffff" || prefix === "64:ff9b:0:0:0:0") {
    return dotted(groups[6], groups[7]);
  }
  return groups[0] === 0x2002 ? dotted(groups[1], groups[2]) : undefined;
}

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family !== 6) return false;
  const ipv4 = embeddedIpv4(ipv6Groups(address));
  if (ipv4) return blocked.check(ipv4, "ipv4");
  return blocked.check(address.split("%")[0], "ipv6");
}

// Everything that is not a public address (IANA special-purpose registries)
const specialPurpose = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3], // multicast and reserved
] as const) {
  specialPurpose.addSubnet(network, prefix, "ipv4");
}
specialPurpose.addSubnet("2001::", 23, "ipv6"); // Teredo, ORCHID...
specialPurpose.addSubnet("2001:db8::", 32, "ipv6"); // documentation
specialPurpose.addSubnet("3fff::", 20, "ipv6"); // documentation
const globalUnicast = new BlockList();
globalUnicast.addSubnet("2000::", 3, "ipv6");

/**
 * Whether an address is on the public internet. Stricter than the guard
 * above, for the requests anyone can have MetaMCP make (see public-json.ts).
 */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !specialPurpose.check(address, "ipv4");
  if (family !== 6) return false;
  const ipv4 = embeddedIpv4(ipv6Groups(address));
  if (ipv4) return !specialPurpose.check(ipv4, "ipv4");
  const plain = address.split("%")[0];
  return (
    globalUnicast.check(plain, "ipv6") && !specialPurpose.check(plain, "ipv6")
  );
}

export async function assertEgressAllowed(target: string | URL): Promise<void> {
  if (process.env.ALLOW_LINK_LOCAL_EGRESS === "true") return;
  const url = typeof target === "string" ? new URL(target) : target;
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new EgressBlockedError(host);
    return;
  }
  // Unresolvable names are left to fail in the request itself
  const addresses = await lookup(host, { all: true, verbatim: true }).catch(
    () => [],
  );
  if (addresses.some(({ address }) => isBlockedAddress(address))) {
    throw new EgressBlockedError(host);
  }
}

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** The request to send to `next`, as fetch() does when it follows. */
function redirectedInit(
  init: RequestInit,
  status: number,
  from: URL,
  next: URL,
): RequestInit {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  let { body } = init;
  let nextMethod = method;
  if (
    (status === 303 && method !== "GET" && method !== "HEAD") ||
    ((status === 301 || status === 302) && method === "POST")
  ) {
    nextMethod = "GET";
    body = undefined;
    for (const name of ["content-type", "content-length", "content-encoding"]) {
      headers.delete(name);
    }
  }
  if (from.origin !== next.origin) {
    for (const name of ["authorization", "cookie", "proxy-authorization"]) {
      headers.delete(name);
    }
  }
  return { ...init, method: nextMethod, headers, body };
}

/** fetch() that refuses metadata / link-local destinations (see above). */
export const guardedFetch: typeof fetch = async (input, init) => {
  if (process.env.ALLOW_LINK_LOCAL_EGRESS === "true") return fetch(input, init);
  if (input instanceof Request || (init?.redirect ?? "follow") !== "follow") {
    // A Request's body cannot be sent twice: its redirects are not followed
    await assertEgressAllowed(input instanceof Request ? input.url : input);
    return fetch(input, { redirect: "manual", ...init });
  }

  let url = new URL(input);
  let request: RequestInit = init ?? {};
  for (let redirects = 0; ; redirects++) {
    await assertEgressAllowed(url);
    const response = await fetch(url.href, { ...request, redirect: "manual" });
    const location = response.headers.get("location");
    if (!REDIRECT_STATUSES.has(response.status) || !location) return response;
    if (redirects === MAX_REDIRECTS) {
      throw new TypeError(`Too many redirects from ${new URL(input).origin}`);
    }
    await response.body?.cancel();
    const next = new URL(location, url);
    request = redirectedInit(request, response.status, url, next);
    url = next;
  }
};
