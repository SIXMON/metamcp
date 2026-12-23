import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/utils/logger", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
const { updateServerErrorStatus } = vi.hoisted(() => ({
  updateServerErrorStatus: vi.fn(async () => undefined),
}));
vi.mock("../../db/repositories/index", () => ({
  mcpServersRepository: { updateServerErrorStatus },
}));
vi.mock("../config.service", () => ({
  configService: { getMcpMaxAttempts: vi.fn(async () => 3) },
}));

import { serverErrorTracker, STABLE_UPTIME_MS } from "./server-error-tracker";

describe("ServerErrorTracker", () => {
  beforeEach(() => {
    updateServerErrorStatus.mockClear();
    serverErrorTracker.resetAllAttempts();
  });

  it("disables a server that keeps crashing", async () => {
    for (let i = 0; i < 3; i++) {
      await serverErrorTracker.recordServerCrash("s1", 1, null, 1_000);
    }
    expect(updateServerErrorStatus).toHaveBeenCalledTimes(1);
  });

  it("does not add up the rare crashes of a server that works", async () => {
    for (let i = 0; i < 10; i++) {
      await serverErrorTracker.recordServerCrash(
        "s1",
        null,
        "SIGKILL",
        STABLE_UPTIME_MS,
      );
    }
    expect(updateServerErrorStatus).not.toHaveBeenCalled();
  });
});
