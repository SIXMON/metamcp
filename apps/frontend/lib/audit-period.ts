import { endOfDay } from "./expiry";

export const AUDIT_PERIODS = ["all", "24h", "7d", "30d", "days"] as const;
export type AuditPeriod = (typeof AUDIT_PERIODS)[number];

const HOURS: Partial<Record<AuditPeriod, number>> = {
  "24h": 24,
  "7d": 7 * 24,
  "30d": 30 * 24,
};

/** The moments a period starts and ends at, where the person is. */
export function auditRange(
  period: AuditPeriod,
  days: { from: string; to: string },
  now = new Date(),
): { from?: string; to?: string } {
  const hours = HOURS[period];
  if (hours) {
    return { from: new Date(now.getTime() - hours * 3_600_000).toISOString() };
  }
  if (period !== "days") return {};
  const start = days.from ? new Date(`${days.from}T00:00:00`) : undefined;
  return {
    from:
      start && !Number.isNaN(start.getTime()) ? start.toISOString() : undefined,
    // The last day is part of it
    to: endOfDay(days.to) ?? undefined,
  };
}
