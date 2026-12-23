import { lookup } from "node:dns";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { isIP, type LookupFunction } from "node:net";

import { isPublicAddress } from "./egress-guard";

/**
 * Reads a JSON document at an address given by somebody who is not signed
 * in. It must not become a way to reach what only MetaMCP can reach:
 *
 * - public addresses only, checked on the address the connection is made
 *   to: a name that resolves to something else the second time (DNS
 *   rebinding) gains nothing;
 * - no redirect, no cookie, no credentials, no proxy of the environment;
 * - a small answer, in a short time.
 */

export class PublicJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublicJsonError";
  }
}

const notPublic = (host: string) =>
  new PublicJsonError(`${host} is not on the public internet`);

const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, "", 0);
    } else if (
      addresses.length === 0 ||
      !addresses.every(({ address }) => isPublicAddress(address))
    ) {
      callback(notPublic(hostname), "", 0);
    } else if (options.all) {
      callback(null, addresses);
    } else {
      callback(null, addresses[0].address, addresses[0].family);
    }
  });
};

export interface PublicJson {
  value: unknown;
  cacheControl: string | undefined;
}

export async function fetchPublicJson(
  url: URL,
  { maxBytes, timeoutMs }: { maxBytes: number; timeoutMs: number },
): Promise<PublicJson> {
  if (url.protocol !== "https:") {
    throw new PublicJsonError("Only https addresses are read");
  }
  // An address written as such is not looked up
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  if (isIP(host) && !isPublicAddress(host)) throw notPublic(host);

  const { response, body } = await new Promise<{
    response: IncomingMessage;
    body: string;
  }>((resolve, reject) => {
    const outgoing = request(
      url,
      {
        headers: { accept: "application/json", "user-agent": "MetaMCP" },
        lookup: publicLookup,
        agent: false,
        signal: AbortSignal.timeout(timeoutMs),
      },
      (response) => {
        const fail = (message: string) => {
          outgoing.destroy();
          reject(new PublicJsonError(message));
        };
        if (response.statusCode !== 200) {
          fail(`${url.host} answered HTTP ${response.statusCode}`);
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            fail(`The answer of ${url.host} is larger than ${maxBytes} bytes`);
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () =>
          resolve({ response, body: Buffer.concat(chunks).toString("utf8") }),
        );
        response.on("error", reject);
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });

  try {
    return {
      value: JSON.parse(body) as unknown,
      cacheControl: response.headers["cache-control"],
    };
  } catch {
    throw new PublicJsonError(`The answer of ${url.host} is not JSON`);
  }
}
