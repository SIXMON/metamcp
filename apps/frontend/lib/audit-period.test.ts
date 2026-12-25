import { expect, it } from "vitest";

import { auditRange } from "./audit-period";

const none = { from: "", to: "" };

it("counts back from now", () => {
  expect(auditRange("24h", none, new Date("2026-12-25T10:00:00Z"))).toEqual({
    from: "2026-12-24T10:00:00.000Z",
  });
  expect(auditRange("all", none)).toEqual({});
});

it("includes both chosen days, where the person is", () => {
  const { from, to } = auditRange("days", {
    from: "2026-12-01",
    to: "2026-12-02",
  });
  expect(new Date(from!).getTime()).toBe(new Date(2026, 11, 1).getTime());
  expect(new Date(to!).getDate()).toBe(2);
  expect(new Date(to!).getHours()).toBe(23);
});

it("accepts a single day", () => {
  expect(auditRange("days", { from: "2026-12-01", to: "" }).to).toBeUndefined();
  expect(auditRange("days", none)).toEqual({ from: undefined, to: undefined });
});
