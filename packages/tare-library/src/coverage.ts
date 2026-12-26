/**
 * Per place, what the brain holds and how much of it conversations read. The injection log is the
 * only record of a read, so a count it cannot answer is null: "not reported", never none.
 */
import type { TareCoverageRow } from "@t3tools/contracts/tareLibrary";

import * as Format from "./format.ts";

const READ_WINDOW_MS = 30 * 24 * 60 * 60_000;
const ADDED_WINDOW_MS = 7 * 24 * 60 * 60_000;

/** An entry in force: not archived, disputed or replaced. */
export interface CoverageEntry {
  /** The name the injection log records it under. */
  readonly name: string;
  readonly scope: string;
  readonly projects: ReadonlyArray<string>;
  /** `YYYY-MM-DD`, or the `YYYY-MM` a preference keeps, or "" when nothing dates it. */
  readonly saved: string;
  /** The day its file last changed, which bounds when an entry `saved` cannot place was added. */
  readonly modified: string;
}

export interface CoverageReads {
  /** Names read at any time; null when the log does not reach back to its start. */
  readonly ever: ReadonlySet<string> | null;
  /** Names read in the last 30 days; null when the log does not cover them. */
  readonly recent: ReadonlySet<string> | null;
  /** The projects conversations were in when something was read. */
  readonly projects: ReadonlyArray<string>;
}

/**
 * What the injection log says was read. `text` is null when there is no log, and `truncated`
 * when it is only the log's tail, whose first line is then a torn one.
 */
export function readsFromLog(input: {
  readonly text: string | null;
  readonly truncated: boolean;
  readonly nowMs: number;
}): CoverageReads {
  if (input.text === null) return { ever: null, recent: null, projects: [] };
  const ever = new Set<string>();
  const recent = new Set<string>();
  const projects = new Set<string>();
  let earliest = Number.POSITIVE_INFINITY;
  const lines = input.text.split(/\r?\n|\r/);
  for (const line of input.truncated ? lines.slice(1) : lines) {
    const entry = Format.parseJsonObject(line);
    if (!entry) continue;
    const at = typeof entry.at === "string" ? Date.parse(entry.at) : Number.NaN;
    const names = Array.isArray(entry.names)
      ? entry.names.filter((name): name is string => typeof name === "string")
      : [];
    if (!Number.isNaN(at)) earliest = Math.min(earliest, at);
    for (const name of names) {
      ever.add(name);
      if (!Number.isNaN(at) && input.nowMs - at <= READ_WINDOW_MS) recent.add(name);
    }
    if (typeof entry.project === "string" && entry.project.trim() !== "") {
      projects.add(entry.project.trim());
    }
  }
  const coversWindow = !input.truncated || input.nowMs - earliest > READ_WINDOW_MS;
  return {
    ever: input.truncated ? null : ever,
    recent: coversWindow ? recent : null,
    projects: [...projects],
  };
}

/**
 * Whether the entry was added in the last 7 days. A file untouched for longer was not, whatever
 * its date leaves open; null only when the date is too coarse and the file changed inside them.
 */
function addedRecently(entry: CoverageEntry, nowMs: number): boolean | null {
  const { saved } = entry;
  const cutoff = Format.formatDay(Format.localDay(nowMs - ADDED_WINDOW_MS));
  if (/^\d{4}-\d{2}-\d{2}$/.test(saved)) return saved > cutoff;
  const month = cutoff.slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(saved) && saved !== month) return saved > month;
  return entry.modified > cutoff ? null : false;
}

/**
 * The name each folder's memory is filed under, by the folder's own lowercased name. A name that
 * two repositories' folders share stands for neither, so it is left out and keeps its own row.
 */
export function projectAliases(
  folders: ReadonlyArray<{ readonly folder: string; readonly project: string }>,
): ReadonlyMap<string, string> {
  const found = new Map<string, string | null>();
  for (const { folder, project } of folders) {
    const key = folder.toLowerCase();
    const held = found.get(key);
    if (held === undefined) found.set(key, project);
    else if (held !== null && held.toLowerCase() !== project.toLowerCase()) found.set(key, null);
  }
  return new Map([...found].filter((pair): pair is [string, string] => pair[1] !== null));
}

/**
 * The folders above the known repositories that stand for one, each with that repository's
 * project: a folder holding exactly one of them. `above` is a repository's folders up to the
 * developer's home, and empty for one inside another repository. A session started in such a
 * folder is filed under the folder's own name, though it can only be about that repository.
 */
export function soleRepositoryAbove(
  repositories: ReadonlyArray<{
    readonly root: string;
    readonly project: string;
    readonly above: ReadonlyArray<string>;
  }>,
): ReadonlyMap<string, string> {
  const beneath = new Map<string, Map<string, string>>();
  for (const { root, project, above } of repositories) {
    for (const folder of above) {
      const held = beneath.get(folder) ?? new Map<string, string>();
      held.set(root, project);
      beneath.set(folder, held);
    }
  }
  return new Map(
    [...beneath].flatMap(([folder, held]) => {
      const [project] = held.values();
      return held.size === 1 && project !== undefined ? [[folder, project] as const] : [];
    }),
  );
}

/**
 * What to show for each filing name: the title of the one app project filed under it, when that
 * is not the name itself. Two app projects in one repository leave its name as it is.
 */
export function projectTitles(
  projects: ReadonlyArray<{ readonly project: string; readonly title: string }>,
): Readonly<Record<string, string>> {
  const titles = new Map<string, string | null>();
  for (const { project, title } of projects) {
    titles.set(project, titles.has(project) ? null : title);
  }
  return Object.fromEntries(
    [...titles].filter((pair): pair is [string, string] => pair[1] !== null && pair[1] !== pair[0]),
  );
}

/** The name a spelling is filed under: its repository's when the folder is a known one. */
const filedUnder = (spelling: string, aliases: ReadonlyMap<string, string>) =>
  aliases.get(spelling.trim().toLowerCase()) ?? spelling;

/**
 * The projects an entry or a proposal names, each under its repository's name and once. The
 * learner names a project after the folder a conversation ran in, so a worktree's finding would
 * otherwise read as a second project called `t3-1f2e`.
 */
export const projectsFiledUnder = (
  projects: ReadonlyArray<string>,
  aliases: ReadonlyMap<string, string>,
): ReadonlyArray<string> => {
  const named = [...new Set(projects.map((spelling) => filedUnder(spelling, aliases)))];
  return named.length === projects.length && named.every((name, at) => name === projects[at])
    ? projects
    : named;
};

interface Tally {
  readonly kind: TareCoverageRow["kind"];
  readonly name: string;
  readonly names: Set<string>;
  held: number;
  added: number;
  undated: boolean;
  read: number;
  never: number;
  proposals: number;
}

/** One row per place that holds an entry, has a proposal waiting or was read in. */
export function coverageRows(input: {
  readonly entries: ReadonlyArray<CoverageEntry>;
  /** Where each waiting proposal would be saved. */
  readonly proposals: ReadonlyArray<Pick<CoverageEntry, "scope" | "projects">>;
  readonly reads: CoverageReads;
  /** `projectAliases`: a worktree's folder name to its repository's. */
  readonly aliases: ReadonlyMap<string, string>;
  readonly nowMs: number;
}): ReadonlyArray<TareCoverageRow> {
  const tallies = new Map<string, Tally>();
  const tally = (key: string, kind: Tally["kind"], name: string) => {
    let held = tallies.get(key);
    if (held === undefined) {
      held = {
        kind,
        name,
        names: new Set(),
        held: 0,
        added: 0,
        undated: false,
        read: 0,
        never: 0,
        proposals: 0,
      };
      tallies.set(key, held);
    }
    return held;
  };
  const projectRow = (spelling: string) => {
    const name = filedUnder(spelling, input.aliases);
    return tally(`project:${name.toLowerCase()}`, "project", name);
  };
  const project = (spelling: string) => {
    const row = projectRow(spelling);
    row.names.add(spelling);
    return row;
  };
  const places = (item: Pick<CoverageEntry, "scope" | "projects">) =>
    item.scope === "universal"
      ? [tally("everywhere", "everywhere", "")]
      : item.scope === "tool"
        ? [tally("tools", "tools", "")]
        : [
            ...new Set(
              item.projects
                .map((spelling) => spelling.trim())
                .filter(Boolean)
                .map(project),
            ),
          ];

  for (const entry of input.entries) {
    const recent = addedRecently(entry, input.nowMs);
    for (const row of places(entry)) {
      row.held += 1;
      if (recent === null) row.undated = true;
      else if (recent) row.added += 1;
      if (input.reads.recent?.has(entry.name)) row.read += 1;
      if (input.reads.ever?.has(entry.name) === false) row.never += 1;
    }
  }
  for (const proposal of input.proposals) {
    for (const row of places(proposal)) row.proposals += 1;
  }
  // A read gives its project a row but no spelling: every worktree a conversation ran in would
  // otherwise be listed under its repository.
  for (const spelling of input.reads.projects) projectRow(spelling);

  return [...tallies.values()].map((row) => ({
    kind: row.kind,
    name: row.name,
    names:
      row.kind === "project"
        ? [row.name, ...[...row.names].filter((spelling) => spelling !== row.name)]
        : [],
    held: row.held,
    added7d: row.undated ? null : row.added,
    read30d: input.reads.recent === null ? null : row.read,
    neverRead: input.reads.ever === null ? null : row.never,
    proposals: row.proposals,
  }));
}
