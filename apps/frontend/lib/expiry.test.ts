import { describe, expect, it } from "vitest";

import { dayIn, dayOf, endOfDay, expiryState } from "./expiry";

describe("expiry", () => {
  it("lasts until the end of the chosen day", () => {
    const end = endOfDay("2027-03-01");
    expect(new Date(end!).getHours()).toBe(23);
    expect(dayOf(end!)).toBe("2027-03-01");
  });

  it("ignores a date that is not complete", () => {
    expect(endOfDay("")).toBeNull();
    expect(endOfDay("2027")).toBeNull();
  });

  it("counts days across months", () => {
    expect(dayIn(30, new Date(2026, 11, 25))).toBe("2027-01-24");
  });

  it("tells what needs attention", () => {
    const now = new Date("2026-12-25T12:00:00Z");
    expect(expiryState(null, now)).toBe("never");
    expect(expiryState("2026-12-25T11:59:59Z", now)).toBe("expired");
    expect(expiryState("2027-01-01T00:00:00Z", now)).toBe("soon");
    expect(expiryState("2027-03-05T00:00:00Z", now)).toBe("later");
  });
});
