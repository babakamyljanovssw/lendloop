import { appError } from "./errors";

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_LOAN_DAYS = 30;
export const MAX_DAYS_AHEAD = 180;

/** Today as YYYY-MM-DD, in UTC. */
export function today(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function parse(date: string): number {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  // The round trip rejects dates like 2026-02-31.
  if (Number.isNaN(ms) || today(ms) !== date) throw appError("INVALID", "That date isn't valid.");
  return ms;
}

/** Whole days from one date to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((parse(to) - parse(from)) / DAY_MS);
}

export function assertLoanDates(startDate: string, endDate: string, now = today()) {
  const length = daysBetween(startDate, endDate) + 1;
  const ahead = daysBetween(now, startDate);
  if (ahead < 0) throw appError("INVALID", "The start date is in the past.");
  if (ahead > MAX_DAYS_AHEAD) throw appError("INVALID", "The start date is too far ahead.");
  if (length < 1) throw appError("INVALID", "The end date is before the start date.");
  if (length > MAX_LOAN_DAYS) {
    throw appError("INVALID", `Loans can be up to ${MAX_LOAN_DAYS} days.`);
  }
}

export function rangesOverlap(
  a: { startDate: string; endDate: string },
  b: { startDate: string; endDate: string },
): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}
