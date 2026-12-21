import { parseTimestampDate } from "~/timestampFormat";

const dayFormatter = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** A `YYYY-MM-DD` day (or `YYYY-MM`) as the reader's locale writes it; the raw text otherwise. */
export function formatLibraryDay(day: string): string {
  const text = day.length === 7 ? `${day}-01` : day;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? parseTimestampDate(`${text}T00:00:00Z`) : null;
  return date ? dayFormatter.format(date) : day;
}
