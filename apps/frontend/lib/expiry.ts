/** The end of a day picked in a date field, where the person is. */
export const endOfDay = (day: string): string | null => {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return null;
  const end = new Date(year, month - 1, date, 23, 59, 59);
  return Number.isNaN(end.getTime()) ? null : end.toISOString();
};

/** A date as a date field writes it, where the person is. */
export const dayOf = (date: Date | string): string => {
  const time = new Date(date);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`;
};

export const dayIn = (days: number, from = new Date()): string => {
  const day = new Date(from);
  day.setDate(day.getDate() + days);
  return dayOf(day);
};

export type ExpiryState = "never" | "expired" | "soon" | "later";

/** As early as the alerts say it. */
const SOON_DAYS = 7;

export function expiryState(
  expiresAt: Date | string | null | undefined,
  now = new Date(),
): ExpiryState {
  if (!expiresAt) return "never";
  const left = new Date(expiresAt).getTime() - now.getTime();
  if (left <= 0) return "expired";
  return left <= SOON_DAYS * 86_400_000 ? "soon" : "later";
}
