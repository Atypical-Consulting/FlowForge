// English like the rest of the app, whatever the language of the system.
// Shared: creating a formatter for every row is what makes a table slow.
const day = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
const full = new Intl.DateTimeFormat("en", {
  dateStyle: "full",
  timeStyle: "medium",
});

/** Beyond it, dates cannot be written, and trying throws. Git allows them. */
const LAST_DATE_MS = 8.64e15;
const isWritable = (timestampMs: number) =>
  Math.abs(timestampMs) <= LAST_DATE_MS;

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
  return isWritable(timestampMs) ? day.format(timestampMs) : "Invalid date";
}

export const fullDate = (timestampMs: number): string =>
  isWritable(timestampMs) ? full.format(timestampMs) : "Invalid date";
