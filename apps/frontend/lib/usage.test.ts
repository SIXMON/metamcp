import { describe, expect, it } from "vitest";

import {
  axisTicks,
  formatDuration,
  formatRate,
  nextSort,
  sortTools,
  type ToolUsage,
} from "./usage";

const plain = (text: string) => text.replace(/\s/g, " ");

describe("axisTicks", () => {
  it.each([
    [0, [0, 1]],
    [1, [0, 1]],
    [3, [0, 1, 2, 3]],
    [7, [0, 2, 4, 6, 8]],
    [40, [0, 10, 20, 30, 40]],
    [41, [0, 20, 40, 60]],
    [1234, [0, 500, 1000, 1500]],
  ])("covers %i with round values", (max, ticks) => {
    expect(axisTicks(max)).toEqual(ticks);
  });
});

describe("formats", () => {
  it.each([
    [null, "—"],
    [84.6, "85 ms"],
    [999.6, "1 s"],
    [1240, "1,2 s"],
    [59_990, "1 min"],
    [150_000, "2,5 min"],
  ])("writes %s ms as %s", (duration, text) => {
    expect(plain(formatDuration(duration, "fr"))).toBe(text);
  });

  it("keeps a decimal for the small rates only", () => {
    expect(plain(formatRate(0.0042, "fr"))).toBe("0,4 %");
    expect(plain(formatRate(0.254, "fr"))).toBe("25 %");
    expect(plain(formatRate(0, "fr"))).toBe("0 %");
  });
});

describe("sorting tools", () => {
  const tool = (toolName: string, calls: number, errors: number) =>
    ({ toolName, calls, errors, medianMs: 1, p95Ms: 1 }) as ToolUsage;
  const tools = [tool("list_10", 10, 5), tool("list_9", 100, 10)];
  const names = (sort: Parameters<typeof sortTools>[1]) =>
    sortTools(tools, sort, "en").map(({ toolName }) => toolName);

  it("compares names as people read them, and errors by their share", () => {
    expect(names({ column: "tool", ascending: true })).toEqual([
      "list_9",
      "list_10",
    ]);
    expect(names({ column: "errors", ascending: false })).toEqual([
      "list_10",
      "list_9",
    ]);
  });

  it("starts with the largest values, and with A for names", () => {
    const byCalls = { column: "calls", ascending: false } as const;
    expect(nextSort(byCalls, "calls").ascending).toBe(true);
    expect(nextSort(byCalls, "p95").ascending).toBe(false);
    expect(nextSort(byCalls, "tool").ascending).toBe(true);
  });
});
