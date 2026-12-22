// Shared: creating a formatter for every row is what makes a table slow.
const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const full = new Intl.DateTimeFormat(undefined, {
  dateStyle: "full",
  timeStyle: "medium",
});

/** "5m ago" in the last week, otherwise the date. */
export function shortDate(timestampMs: number, now = Date.now()): string {
  const minutes = Math.floor((now - timestampMs) / 60_000);
  // Clocks drift by a few minutes; anything further ahead gets its real date.
  if (minutes >= -5) {
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
    if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / 1440)}d ago`;
  }
  return day.format(timestampMs);
}

export const fullDate = (timestampMs: number): string =>
  full.format(timestampMs);
