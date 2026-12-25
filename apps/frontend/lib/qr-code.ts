/**
 * QR codes (ISO/IEC 18004): bytes, with the lowest error correction, which is
 * enough on a screen and keeps the squares large. Up to version 20, that is
 * 858 characters.
 */
const ERROR_CODEWORDS_PER_BLOCK = [
  7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28,
];
const BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8];

/** Marks error correction level L in the format information. */
const LEVEL_BITS = 1;

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const bit = (value: number, index: number) => ((value >>> index) & 1) === 1;

/** Where the small squares of a version are, on both axes. */
function alignmentCenters(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const last = version * 4 + 10;
  return [
    6,
    ...Array.from({ length: count - 1 }, (_, i) => last - i * step).reverse(),
  ];
}

/** Modules left for data, once the fixed patterns are drawn. */
function dataModules(version: number): number {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const count = Math.floor(version / 7) + 2;
    modules -= (25 * count - 10) * count - 55;
    if (version >= 7) modules -= 36;
  }
  return modules;
}

/** Product in the field the error correction is computed in. */
function multiply(a: number, b: number): number {
  let product = 0;
  for (let i = 7; i >= 0; i--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> i) & 1) * a;
  }
  return product;
}

function errorCodewords(data: number[], degree: number): number[] {
  const divisor = [...Array<number>(degree - 1).fill(0), 1];
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      divisor[j] = multiply(divisor[j]!, root) ^ (divisor[j + 1] ?? 0);
    }
    root = multiply(root, 2);
  }
  const remainder = Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ remainder.shift()!;
    remainder.push(0);
    divisor.forEach((coefficient, i) => {
      remainder[i]! ^= multiply(coefficient, factor);
    });
  }
  return remainder;
}

/** The data then its error correction, interleaved by blocks. */
function codewords(version: number, data: number[]): number[] {
  const blocks = BLOCKS[version - 1]!;
  const errorLength = ERROR_CODEWORDS_PER_BLOCK[version - 1]!;
  const total = Math.floor(dataModules(version) / 8);
  const shortBlocks = blocks - (total % blocks);
  const shortLength = Math.floor(total / blocks) - errorLength;

  const dataBlocks: number[][] = [];
  for (let i = 0, start = 0; i < blocks; i++) {
    const length = shortLength + (i < shortBlocks ? 0 : 1);
    dataBlocks.push(data.slice(start, start + length));
    start += length;
  }
  const errorBlocks = dataBlocks.map((block) =>
    errorCodewords(block, errorLength),
  );
  const interleave = (all: number[][], length: number) =>
    Array.from({ length }, (_, i) => all.map((block) => block[i])).flat();
  return [
    ...interleave(dataBlocks, shortLength + 1),
    ...interleave(errorBlocks, errorLength),
  ].filter((byte) => byte !== undefined);
}

/** How hard a pattern is to read: runs, blocks, false corners, balance. */
function penalty(modules: boolean[][]): number {
  const size = modules.length;
  const columns = modules.map((_, x) => modules.map((row) => row[x]!));
  let score = 0;
  for (const line of [...modules, ...columns]) {
    const text = line.map((dark) => (dark ? "1" : "0")).join("");
    for (const [run] of text.matchAll(/0{5,}|1{5,}/g)) score += run.length - 2;
    for (const corner of ["10111010000", "00001011101"]) {
      for (
        let at = text.indexOf(corner);
        at >= 0;
        at = text.indexOf(corner, at + 1)
      ) {
        score += 40;
      }
    }
  }
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const square = modules[y]![x];
      if (square) dark++;
      if (
        square === modules[y]![x + 1] &&
        square === modules[y + 1]?.[x] &&
        square === modules[y + 1]?.[x + 1]
      ) {
        score += 3;
      }
    }
  }
  const imbalance = Math.abs(dark * 20 - size * size * 10) / (size * size);
  return score + Math.max(0, Math.ceil(imbalance) - 1) * 10;
}

/** The dark modules of the QR code of a text, by row. */
export function qrCode(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const capacity = (version: number) =>
    Math.floor(dataModules(version) / 8) -
    BLOCKS[version - 1]! * ERROR_CODEWORDS_PER_BLOCK[version - 1]!;
  const lengthBits = (version: number) => (version < 10 ? 8 : 16);
  const version =
    BLOCKS.findIndex(
      (_, i) => 4 + lengthBits(i + 1) + bytes.length * 8 <= capacity(i + 1) * 8,
    ) + 1;
  if (version === 0) throw new RangeError("Too long for a QR code");

  // Byte mode, the length, the bytes, then padding
  const bits: boolean[] = [];
  const append = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push(bit(value, i));
  };
  append(4, 4);
  append(bytes.length, lengthBits(version));
  for (const byte of bytes) append(byte, 8);
  append(0, Math.min(4, capacity(version) * 8 - bits.length));
  append(0, (8 - (bits.length % 8)) % 8);
  for (
    let pad = 0xec;
    bits.length < capacity(version) * 8;
    pad ^= 0xec ^ 0x11
  ) {
    append(pad, 8);
  }
  const data = Array.from({ length: bits.length / 8 }, (_, i) =>
    bits
      .slice(i * 8, i * 8 + 8)
      .reduce((byte, dark) => (byte << 1) | Number(dark), 0),
  );

  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false),
  );
  const fixed = modules.map((row) => [...row]);
  const draw = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y]![x] = dark;
    fixed[y]![x] = true;
  };

  for (let i = 0; i < size; i++) {
    draw(6, i, i % 2 === 0);
    draw(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        draw(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
    }
  }
  const centers = alignmentCenters(version);
  const end = centers.at(-1);
  for (const cx of centers) {
    for (const cy of centers) {
      // Not over the large squares
      if ((cx === 6 && (cy === 6 || cy === end)) || (cx === end && cy === 6)) {
        continue;
      }
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          draw(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  if (version >= 7) {
    let remainder = version;
    for (let i = 0; i < 12; i++) {
      remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
    }
    const information = (version << 12) | remainder;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      draw(a, b, bit(information, i));
      draw(b, a, bit(information, i));
    }
  }
  const drawFormat = (mask: number) => {
    const value = (LEVEL_BITS << 3) | mask;
    let remainder = value;
    for (let i = 0; i < 10; i++) {
      remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
    }
    const format = ((value << 10) | remainder) ^ 0x5412;
    for (let i = 0; i <= 5; i++) draw(8, i, bit(format, i));
    draw(8, 7, bit(format, 6));
    draw(8, 8, bit(format, 7));
    draw(7, 8, bit(format, 8));
    for (let i = 9; i < 15; i++) draw(14 - i, 8, bit(format, i));
    for (let i = 0; i < 8; i++) draw(size - 1 - i, 8, bit(format, i));
    for (let i = 8; i < 15; i++) draw(8, size - 15 + i, bit(format, i));
    draw(8, size - 8, true);
  };
  drawFormat(0);

  // The data goes up and down, two columns at a time, from the right
  const stream = codewords(version, data);
  let at = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (!fixed[y]![x] && at < stream.length * 8) {
          modules[y]![x] = bit(stream[at >>> 3]!, 7 - (at & 7));
          at++;
        }
      }
    }
  }

  const applyMask = (mask: number) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!fixed[y]![x] && MASKS[mask]!(x, y)) {
          modules[y]![x] = !modules[y]![x];
        }
      }
    }
  };
  const scores = MASKS.map((_, mask) => {
    applyMask(mask);
    drawFormat(mask);
    const score = penalty(modules);
    applyMask(mask);
    return score;
  });
  const best = scores.indexOf(Math.min(...scores));
  applyMask(best);
  drawFormat(best);
  return modules;
}
