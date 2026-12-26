/**
 * The Library's coverage table: per project, what the brain holds and how much of it is read.
 * The server counts; this is how a row is ordered, named, worded and opened.
 */
import type { TareCoverageRow } from "@t3tools/contracts";
import { msg, type M } from "gt-i18n";

import type { TareMemoryPlace, TareMemoryView } from "./tareMemory.ts";
import { tareMemoryProjectNames } from "./tareMemory.ts";

export const TARE_COVERAGE_COLUMNS = [
  {
    key: "held",
    label: msg({ context: "table column, how many memory entries are kept for a project" })`Held`,
  },
  {
    key: "added7d",
    label: msg({
      context: "table column, memory entries saved in the last 7 days",
    })`Added in 7 days`,
  },
  {
    key: "read30d",
    label: msg({
      context: "table column, memory entries a conversation was given in the last 30 days",
    })`Read in 30 days`,
  },
  {
    key: "neverRead",
    label: msg({
      context: "table column, memory entries no conversation was ever given",
    })`Never read`,
  },
  {
    key: "proposals",
    label: msg({ context: "table column, proposals waiting for the developer" })`Waiting`,
  },
] as const;

export type TareCoverageColumn = (typeof TARE_COVERAGE_COLUMNS)[number]["key"];

/** A count as the table writes it. One the brain's files cannot give is said to be so, never 0. */
export const tareCoverageCount = (value: number | null, resolve: M) =>
  value === null
    ? resolve(msg({ context: "a count that was not recorded, so it is unknown" })`Not reported`)
    : String(value);

export const tareCoverageRowKey = (row: TareCoverageRow) =>
  row.kind === "project" ? `project:${row.name}` : row.kind;

const EVERYWHERE = msg({ context: "applies in every project" })`Everywhere`;
const TOOLS = msg({ context: "memory entries that apply wherever a tool is used" })`Tools`;

export const tareCoverageRowLabel = (row: TareCoverageRow, resolve: M) =>
  row.kind === "everywhere"
    ? resolve(EVERYWHERE)
    : row.kind === "tools"
      ? resolve(TOOLS)
      : row.name;

const KIND_ORDER: ReadonlyArray<TareCoverageRow["kind"]> = ["everywhere", "tools", "project"];

/** Most held first, so what is thin sinks to the end; then the two that are not projects. */
export function sortTareCoverageRows(
  rows: ReadonlyArray<TareCoverageRow>,
): ReadonlyArray<TareCoverageRow> {
  return [...rows].sort(
    (a, b) =>
      b.held - a.held ||
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      a.name.localeCompare(b.name),
  );
}

/** The rows whose name, or a name folded into it, holds every word typed. */
export function filterTareCoverageRows(
  rows: ReadonlyArray<TareCoverageRow>,
  query: string,
  resolve: M,
): ReadonlyArray<TareCoverageRow> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((row) => {
    const text = [tareCoverageRowLabel(row, resolve), ...row.names].join("\n").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

const rowPlace = (row: TareCoverageRow): TareMemoryPlace =>
  row.kind === "project" ? { kind: "project", project: row.names.join(",") } : { kind: row.kind };

/** The Memory list a row opens, or null when it would be empty: a project only read in. */
export const tareCoverageRowView = (row: TareCoverageRow): TareMemoryView | null =>
  row.held + row.proposals > 0 ? rowPlace(row) : null;

/** The list of a row's never-read entries, or null when there is none to show. */
export const tareCoverageNeverReadView = (row: TareCoverageRow): TareMemoryView | null =>
  row.neverRead !== null && row.neverRead > 0
    ? { kind: "never-read", within: rowPlace(row) }
    : null;

/** A row's counts on one line, for a client with no room for columns. */
export function tareCoverageRowLine(
  row: TareCoverageRow,
  columns: ReadonlyArray<TareCoverageColumn>,
  resolve: M,
): string {
  return TARE_COVERAGE_COLUMNS.filter((column) => columns.includes(column.key))
    .map((column) => `${resolve(column.label)} ${tareCoverageCount(row[column.key], resolve)}`)
    .join(" · ");
}

const placeLabel = (place: TareMemoryPlace, resolve: M) =>
  place.kind === "everywhere"
    ? resolve(EVERYWHERE)
    : place.kind === "tools"
      ? resolve(TOOLS)
      : place.kind === "project"
        ? (tareMemoryProjectNames(place.project)[0] ?? null)
        : null;

/**
 * What to call a filter the coverage table can set, for a chip that shows it is on. Null for the
 * filters every Memory page has its own chip for.
 */
export function tareCoverageViewLabel(view: TareMemoryView, resolve: M): string | null {
  if (view.kind === "never-read") {
    return [resolve(TARE_COVERAGE_COLUMNS[3].label), placeLabel(view.within, resolve)]
      .filter((piece) => piece !== null)
      .join(" · ");
  }
  return view.kind === "out-of-date" || view.kind === "due" || view.kind === "archived"
    ? null
    : placeLabel(view, resolve);
}
