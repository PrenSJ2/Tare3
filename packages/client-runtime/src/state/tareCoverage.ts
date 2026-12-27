/**
 * The Library's coverage table: per project, what the brain holds and how much of it is read.
 * The server counts; this is how a row is ordered, named, worded and opened.
 */
import type { TareCoverageRow, TareProjectTitles } from "@t3tools/contracts/tareLibrary";
import { msg, part, plural, type M } from "gt-i18n";

import { tareProjectHint, tareProjectLabel } from "./tareLibrary.ts";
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

/** A count as the table writes it. One the brain's files cannot give is a dash, never 0. */
export const tareCoverageCount = (value: number | null) => (value === null ? "–" : String(value));

/** What the dash stands for, for a tooltip and for a screen reader. */
export const tareCoverageNotReported = (resolve: M) =>
  resolve(
    msg({
      context:
        "explains a dash in a table of counts: this count was not recorded, so it is unknown",
    })`Not reported`,
  );

export const tareCoverageRowKey = (row: TareCoverageRow) =>
  row.kind === "project" ? `project:${row.name}` : row.kind;

const EVERYWHERE = msg({ context: "applies in every project" })`Everywhere`;
const TOOLS = msg({ context: "memory entries that apply wherever a tool is used" })`Tools`;

export const tareCoverageRowLabel = (
  row: TareCoverageRow,
  resolve: M,
  titles?: TareProjectTitles,
) =>
  row.kind === "everywhere"
    ? resolve(EVERYWHERE)
    : row.kind === "tools"
      ? resolve(TOOLS)
      : tareProjectLabel(row.name, titles).label;

/** "unlinked folder" for a row named after a folder no project could be found for, else null. */
export const tareCoverageRowHint = (row: TareCoverageRow, resolve: M) =>
  row.kind === "project" ? tareProjectHint(row.name, resolve) : null;

/**
 * The rows worth a line each, and the projects that hold nothing, added nothing and have nothing
 * waiting: those were only read in, and are counted together at the end of the table.
 */
export function splitTareCoverageRows(rows: ReadonlyArray<TareCoverageRow>): {
  readonly held: ReadonlyArray<TareCoverageRow>;
  readonly empty: ReadonlyArray<TareCoverageRow>;
} {
  const isEmpty = (row: TareCoverageRow) =>
    row.kind === "project" && row.held === 0 && !row.added7d && row.proposals === 0;
  return { held: rows.filter((row) => !isEmpty(row)), empty: rows.filter(isEmpty) };
}

/** The one line the projects holding nothing share, and the names it opens to. */
export function tareCoverageEmptyLine(
  rows: ReadonlyArray<TareCoverageRow>,
  resolve: M,
  titles?: TareProjectTitles,
) {
  const count = rows.length;
  return {
    label: resolve(
      msg`${plural(
        { count },
        {
          one: part`${{ count }} project holds no memory yet`,
          other: part`${{ count }} projects hold no memory yet`,
        },
      )}`,
    ),
    names: rows.map((row) => tareCoverageRowLabel(row, resolve, titles)).join(", "),
  };
}

/** How much of what a row holds no conversation was ever given, 0 to 1; null when unknown. */
export const tareCoverageNeverReadShare = (row: TareCoverageRow) =>
  row.neverRead === null || row.held === 0 ? null : Math.min(1, row.neverRead / row.held);

/** From this share up, a row's never-read count is drawn as the thing to look at. */
const MOSTLY_UNREAD = 0.5;

export const tareCoverageMostlyUnread = (row: TareCoverageRow) =>
  (tareCoverageNeverReadShare(row) ?? 0) >= MOSTLY_UNREAD;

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
  titles?: TareProjectTitles,
): ReadonlyArray<TareCoverageRow> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((row) => {
    const text = [tareCoverageRowLabel(row, resolve, titles), ...row.names]
      .join("\n")
      .toLowerCase();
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

/**
 * A row on one line, for a client with no room for columns: that it is an unlinked folder, then
 * its counts. A count of none is left out, so the line is what the row has; `spoken` says an
 * unknown count in words, for a screen reader.
 */
export function tareCoverageRowLine(
  row: TareCoverageRow,
  columns: ReadonlyArray<TareCoverageColumn>,
  resolve: M,
  spoken = false,
): string {
  const counts = TARE_COVERAGE_COLUMNS.filter(
    (column) => columns.includes(column.key) && row[column.key] !== 0,
  ).map((column) => {
    const value = row[column.key];
    const count =
      value === null && spoken ? tareCoverageNotReported(resolve) : tareCoverageCount(value);
    return `${resolve(column.label)} ${count}`;
  });
  const hint = tareCoverageRowHint(row, resolve);
  return [...(hint === null ? [] : [hint]), ...counts].join(" · ");
}

const placeLabel = (place: TareMemoryPlace, resolve: M, titles?: TareProjectTitles) =>
  place.kind === "everywhere"
    ? resolve(EVERYWHERE)
    : place.kind === "tools"
      ? resolve(TOOLS)
      : place.kind === "project"
        ? tareProjectLabel(tareMemoryProjectNames(place.project)[0] ?? "", titles).label || null
        : null;

/**
 * What to call a filter the coverage table can set, for a chip that shows it is on. Null for the
 * filters every Memory page has its own chip for.
 */
export function tareCoverageViewLabel(
  view: TareMemoryView,
  resolve: M,
  titles?: TareProjectTitles,
): string | null {
  if (view.kind === "never-read") {
    return [resolve(TARE_COVERAGE_COLUMNS[3].label), placeLabel(view.within, resolve, titles)]
      .filter((piece) => piece !== null)
      .join(" · ");
  }
  return view.kind === "out-of-date" || view.kind === "due" || view.kind === "archived"
    ? null
    : placeLabel(view, resolve, titles);
}
