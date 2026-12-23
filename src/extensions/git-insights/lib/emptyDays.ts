import type { DailyCommitCount } from "../types";

const DAY_MS = 86_400_000;

/**
 * The backend only sends days with commits. Add the ones between, or two bars
 * a month apart look like two days in a row.
 */
export function withEmptyDays(days: DailyCommitCount[]): DailyCommitCount[] {
  if (days.length === 0) return days;
  const counts = new Map(days.map((d) => [d.date, d.count]));
  const first = Date.parse(days[0].date);
  const length = (Date.parse(days[days.length - 1].date) - first) / DAY_MS + 1;
  // A commit can be dated years ahead: no bar would be wide enough to be seen
  if (!(length <= 366)) return days;
  return Array.from({ length }, (_, i) => {
    const date = new Date(first + i * DAY_MS).toISOString().slice(0, 10);
    return { date, count: counts.get(date) ?? 0 };
  });
}
