import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

/** What people need to see why a server failed is at the end. */
const KEPT_CHARACTERS = 4_000;

const outputs = new WeakMap<Transport, string>();

/** Keeps the end of what the process behind a transport prints on stderr. */
export function keepOutput(transport: Transport, chunk: Buffer): void {
  outputs.set(
    transport,
    ((outputs.get(transport) ?? "") + chunk.toString()).slice(-KEPT_CHARACTERS),
  );
}

export const outputOf = (transport: Transport | undefined): string =>
  ((transport && outputs.get(transport)) ?? "").trim();
