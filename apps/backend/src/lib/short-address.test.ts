import { expect, it } from "vitest";

import { shortAddress } from "./short-address";

it.each([
  ["2001:0db8:0001:0002:0000:0000:0000:0000", "2001:db8:1:2::"],
  ["0000:0000:0000:0000:0000:0000:0000:0000", null],
  ["192.0.2.7", "192.0.2.7"],
  ["not an address", "not an address"],
  ["", ""],
  [null, null],
])("shortens %s", (address, short) => {
  expect(shortAddress(address)).toBe(short);
});
