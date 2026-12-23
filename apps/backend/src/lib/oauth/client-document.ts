import type { OAuthClient } from "@repo/zod-types";

import logger from "@/utils/logger";

import { validateRedirectUri } from "../../routers/oauth/utils";
import { fetchPublicJson } from "../net/public-json";
import {
  contactsOrNull,
  isClientName,
  textOrNull,
  webAddressOrNull,
} from "./client-metadata";

/**
 * Clients that do not register: their client_id is the address of a public
 * document that describes them (OAuth Client ID Metadata Documents, which
 * the MCP specification prefers to dynamic registration). Whoever controls
 * the address controls the client: unlike the name of a registered client,
 * its host can be trusted, and the consent page shows it.
 *
 * MetaMCP must be able to reach the internet for that. Where it cannot,
 * OAUTH_CLIENT_ID_DOCUMENTS=false makes clients register as before.
 */

export const clientDocumentsEnabled = (): boolean =>
  process.env.OAUTH_CLIENT_ID_DOCUMENTS !== "false";

/** Our own client ids start with "mcp_client_". */
export const isDocumentClientId = (clientId: string): boolean =>
  clientId.startsWith("https://");

const MAX_BYTES = 10 * 1024;
const TIMEOUT_MS = 5_000;
const MAX_REDIRECT_URIS = 50;

// The consent page needs the document three times in a row
const MIN_TTL_MS = 60_000;
const MAX_TTL_MS = 60 * 60_000;
const DEFAULT_TTL_MS = 5 * 60_000;
const MAX_CACHED = 500;

/** The document cannot be used; the message is meant for the user. */
export class ClientDocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClientDocumentError";
  }
}

/** The address, when it may name a client. */
function documentAddress(clientId: string): URL {
  const invalid = () =>
    new ClientDocumentError(
      "client_id is not a valid address: https, with a path, without credentials, fragment or dot segments",
    );
  if (clientId.length > 2048 || !URL.canParse(clientId)) throw invalid();
  const url = new URL(clientId);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    clientId.includes("#") ||
    url.pathname === "/" ||
    // As written: URL has already resolved them
    /\/\.{1,2}(?=[/?]|$)/.test(clientId)
  ) {
    throw invalid();
  }
  if (clientId === process.env.APP_URL?.replace(/\/+$/, "")) throw invalid();
  return url;
}

const FORBIDDEN = ["client_secret", "client_secret_expires_at"];

/** Reads what the document says; throws when it does not describe a client. */
export function clientFromDocument(
  clientId: string,
  document: unknown,
): OAuthClient {
  const refuse = (reason: string) =>
    new ClientDocumentError(`The document of this client ${reason}`);
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    throw refuse("is not a JSON object");
  }
  const metadata = document as Record<string, unknown>;
  // Exactly the same text, or anyone could speak for the client
  if (metadata.client_id !== clientId) {
    throw refuse("names another client_id");
  }
  if (!metadata.client_name || !isClientName(metadata.client_name)) {
    throw refuse("has no valid client_name");
  }
  if (FORBIDDEN.some((field) => field in metadata)) {
    throw refuse("contains a client secret, although it is public");
  }
  const method = metadata.token_endpoint_auth_method ?? "none";
  if (method !== "none") {
    throw refuse(
      'asks for a token endpoint authentication other than "none", which MetaMCP does not support for such clients',
    );
  }
  const listed = (field: string, needed: string) =>
    metadata[field] === undefined ||
    (Array.isArray(metadata[field]) && metadata[field].includes(needed));
  if (
    !listed("grant_types", "authorization_code") ||
    !listed("response_types", "code")
  ) {
    throw refuse("does not allow the authorization code flow");
  }
  const redirectUris = metadata.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length > MAX_REDIRECT_URIS) {
    throw refuse("has no valid redirect_uris");
  }
  // Those MetaMCP would refuse (custom schemes) do not make the others wrong
  const usable = redirectUris.filter(
    (uri): uri is string => typeof uri === "string" && validateRedirectUri(uri),
  );
  if (usable.length === 0) throw refuse("has no valid redirect_uris");

  return {
    client_id: clientId,
    client_secret: null,
    client_name: metadata.client_name,
    redirect_uris: usable,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: textOrNull(metadata.scope) ?? "admin",
    client_uri: webAddressOrNull(metadata.client_uri),
    logo_uri: webAddressOrNull(metadata.logo_uri),
    contacts: contactsOrNull(metadata.contacts),
    tos_uri: webAddressOrNull(metadata.tos_uri),
    policy_uri: webAddressOrNull(metadata.policy_uri),
    software_id: textOrNull(metadata.software_id),
    software_version: textOrNull(metadata.software_version),
    created_at: new Date(),
  };
}

/** How long the document may be kept, within our own limits. */
export function documentTtlMs(cacheControl: string | undefined): number {
  const directives = cacheControl?.toLowerCase() ?? "";
  if (/\bno-(store|cache)\b/.test(directives)) return MIN_TTL_MS;
  const maxAge = /\bmax-age=(\d+)/.exec(directives)?.[1];
  if (maxAge === undefined) return DEFAULT_TTL_MS;
  return Math.min(Math.max(Number(maxAge) * 1000, MIN_TTL_MS), MAX_TTL_MS);
}

const cache = new Map<string, { client: OAuthClient; expiresAt: number }>();
const inProgress = new Map<string, Promise<OAuthClient>>();

async function read(clientId: string): Promise<OAuthClient> {
  const url = documentAddress(clientId);
  let answer;
  try {
    answer = await fetchPublicJson(url, {
      maxBytes: MAX_BYTES,
      timeoutMs: TIMEOUT_MS,
    });
  } catch (error) {
    // The details may tell a stranger about our network: for the log only
    logger.warn(`Could not read the OAuth client document ${url.href}:`, error);
    throw new ClientDocumentError(
      `The document of this client could not be read at ${url.host}`,
    );
  }
  const client = clientFromDocument(clientId, answer.value);
  // Failures are not kept: the next attempt asks again
  if (cache.size >= MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(clientId, {
    client,
    expiresAt: Date.now() + documentTtlMs(answer.cacheControl),
  });
  return client;
}

/** The client a document describes. Throws ClientDocumentError. */
export function clientOfDocument(clientId: string): Promise<OAuthClient> {
  const cached = cache.get(clientId);
  if (cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(cached.client);
  }
  cache.delete(clientId);
  let reading = inProgress.get(clientId);
  if (!reading) {
    reading = read(clientId).finally(() => inProgress.delete(clientId));
    inProgress.set(clientId, reading);
  }
  return reading;
}

export function clearClientDocuments(): void {
  cache.clear();
}
