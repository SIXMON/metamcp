import { createHmac } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function fromBase32(text: string): Buffer {
  let bits = "";
  for (const letter of text.replace(/=+$/, "")) {
    bits += BASE32.indexOf(letter).toString(2).padStart(5, "0");
  }
  return Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)),
  );
}

/** The code an authenticator app shows for such an address (RFC 6238). */
export function codeFor(totpUri: string, at = Date.now()): string {
  const { searchParams } = new URL(totpUri);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(
    BigInt(Math.floor(at / 1000 / Number(searchParams.get("period") ?? 30))),
  );
  const hash = createHmac("sha1", fromBase32(searchParams.get("secret") ?? ""))
    .update(counter)
    .digest();
  const offset = hash[hash.length - 1] & 0xf;
  const code = (hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, "0");
}
