import logger from "@/utils/logger";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 365;

/** Days a log is kept according to `variable`; null keeps it forever. */
export function retentionDays(variable: string): number | null {
  const raw = process.env[variable];
  if (raw === undefined || raw.trim() === "") return DEFAULT_DAYS;
  const days = Number(raw);
  // 0 (or a negative value) keeps entries forever. Half a day must not.
  return Number.isFinite(days) && days > 0
    ? Math.max(1, Math.floor(days))
    : null;
}

export interface RetainedLog {
  /** Name used in the backend's own log. */
  label: string;
  /** Environment variable holding the retention period, in days. */
  variable: string;
  /** Removes the entries older than `cutoff`, returns how many. */
  deleteOlderThan(cutoff: Date): Promise<number>;
}

export async function applyRetention(log: RetainedLog): Promise<void> {
  const days = retentionDays(log.variable);
  if (!days) return;
  try {
    const removed = await log.deleteOlderThan(
      new Date(Date.now() - days * DAY_MS),
    );
    if (removed > 0) {
      logger.info(
        `${log.label}: removed ${removed} entr${removed === 1 ? "y" : "ies"} older than ${days} days`,
      );
    }
  } catch (error) {
    logger.error(`${log.label} retention failed:`, error);
  }
}

/** Deletes the entries past their retention period now and once a day. */
export function startLogRetention(logs: RetainedLog[]): void {
  const run = async () => {
    for (const log of logs) {
      await applyRetention(log);
    }
  };
  void run();
  setInterval(run, DAY_MS).unref();
}
