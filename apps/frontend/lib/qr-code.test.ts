import { createHash } from "node:crypto";

import { expect, it } from "vitest";

import { qrCode } from "./qr-code";

const draw = (text: string) =>
  qrCode(text)
    .map((row) => row.map((dark) => (dark ? "#" : ".")).join(""))
    .join("\n");
const digest = (text: string) =>
  createHash("sha256").update(draw(text)).digest("hex").slice(0, 16);

it("draws codes that readers were checked to understand", () => {
  expect(draw("A")).toMatchInlineSnapshot(`
    "#######..#.##.#######
    #.....#..###..#.....#
    #.###.#.##.##.#.###.#
    #.###.#..#.#..#.###.#
    #.###.#...#.#.#.###.#
    #.....#.....#.#.....#
    #######.#.#.#.#######
    ........##.##........
    ###.########.##...#..
    #.##....#.....#...##.
    .#.####..##.#...#...#
    .#.##...##....#...#..
    ..##.##.#...#.#.#.#.#
    ........#..#.#.#.#.#.
    #######.#.##.###.####
    #.....#.######.###...
    #.###.#.##.#.###.##.#
    #.###.#..##...#...##.
    #.###.#.##..#...#...#
    #.....#.#.....#...##.
    #######.###.#.#.#.###"
  `);
  expect({
    address: digest(
      "otpauth://totp/MetaMCP%20(metamcp.example.com):someone%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA&issuer=MetaMCP%20(metamcp.example.com)&digits=6&period=30",
    ),
    accents: digest("é".repeat(20)),
    long: digest("x".repeat(400)),
    longest: digest("The quick brown fox 0123456789 ".repeat(27)),
  }).toMatchInlineSnapshot(`
    {
      "accents": "c63b023637cec717",
      "address": "4fb0a2b4749bcccf",
      "long": "eec89062912e0475",
      "longest": "fa357a0ada8d4bc9",
    }
  `);
});

it("grows with the text, up to a limit", () => {
  expect(qrCode("A")).toHaveLength(21);
  expect(qrCode("x".repeat(858))).toHaveLength(97);
  expect(() => qrCode("x".repeat(859))).toThrow(RangeError);
});
