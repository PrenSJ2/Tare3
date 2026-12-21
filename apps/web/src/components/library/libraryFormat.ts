import { formatTareLibraryDay } from "@t3tools/client-runtime/state/tare-library";

/** A `YYYY-MM-DD` day (or `YYYY-MM`) as the reader's locale writes it; the raw text otherwise. */
export const formatLibraryDay = (day: string): string => formatTareLibraryDay(day);
