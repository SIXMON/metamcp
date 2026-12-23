import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyRetention, retentionDays } from "./log-retention";

vi.mock("@/utils/logger", () => ({
  default: { info: vi.fn(), error: vi.fn() },
}));

const VARIABLE = "TEST_LOG_RETENTION_DAYS";

describe("log retention", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("defaults to one year, and 0 keeps entries forever", () => {
    expect(retentionDays(VARIABLE)).toBe(365);
    vi.stubEnv(VARIABLE, "90");
    expect(retentionDays(VARIABLE)).toBe(90);
    vi.stubEnv(VARIABLE, "0");
    expect(retentionDays(VARIABLE)).toBeNull();
    vi.stubEnv(VARIABLE, "0.5");
    expect(retentionDays(VARIABLE)).toBe(1);
    vi.stubEnv(VARIABLE, "soon");
    expect(retentionDays(VARIABLE)).toBeNull();
  });

  it("deletes what is older than the period", async () => {
    vi.stubEnv(VARIABLE, "30");
    const deleteOlderThan = vi.fn(async () => 2);
    await applyRetention({ label: "Log", variable: VARIABLE, deleteOlderThan });
    expect(deleteOlderThan).toHaveBeenCalledWith(
      new Date("2026-11-23T12:00:00Z"),
    );
  });

  it("deletes nothing when entries are kept forever", async () => {
    vi.stubEnv(VARIABLE, "0");
    const deleteOlderThan = vi.fn(async () => 0);
    await applyRetention({ label: "Log", variable: VARIABLE, deleteOlderThan });
    expect(deleteOlderThan).not.toHaveBeenCalled();
  });

  it("survives a database error", async () => {
    const deleteOlderThan = vi.fn(async () => {
      throw new Error("connection lost");
    });
    await expect(
      applyRetention({ label: "Log", variable: VARIABLE, deleteOlderThan }),
    ).resolves.toBeUndefined();
  });
});
