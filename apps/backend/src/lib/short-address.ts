import { isIPv6 } from "node:net";

/**
 * An address as people read it. better-auth keeps the network of an IPv6 one,
 * written in full: "2001:0db8:0001:0002:0000:0000:0000:0000".
 */
export function shortAddress(address: string | null): string | null {
  if (!address || !isIPv6(address)) return address;
  const short = new URL(`http://[${address}]`).hostname.slice(1, -1);
  // What is left of "::1", the computer MetaMCP runs on
  return short === "::" ? null : short;
}
