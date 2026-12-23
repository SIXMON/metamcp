/**
 * What an OAuth client says about itself, when it registers or in its own
 * document. Anyone can be a client: it is only kept when it is short text,
 * and its links when they are web addresses.
 */

export const textOrNull = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 && value.length <= 500
    ? value
    : null;

export const webAddressOrNull = (value: unknown): string | null => {
  const address = textOrNull(value);
  return address && /^https?:\/\//i.test(address) && URL.canParse(address)
    ? address
    : null;
};

export const contactsOrNull = (value: unknown): string[] | null =>
  Array.isArray(value)
    ? value
        .filter((contact): contact is string => textOrNull(contact) !== null)
        .slice(0, 10)
    : null;

/** Shown on the consent page: short and printable. */
export const isClientName = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 100 &&
  ![...value].some((char) => char < " " || char === "\u007f");
