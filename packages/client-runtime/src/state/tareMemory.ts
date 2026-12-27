import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  type TareMemoryLintEntry,
  type TareMemoryLintReport,
  type TareMemoryRecallInput,
  type TareMemoryRecalled,
  type TareMemoryRememberInput,
  type TareMemoryStaleEntry,
} from "@t3tools/contracts/tare/memory";
import { type TareMemoryEntry } from "@t3tools/contracts/tareLibrary";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, type M } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { NeedsYouDecision } from "./needsYou.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";
import {
  filterTareMemoryRows,
  tareMemoryFilterFromKey,
  tareMemoryFilterKey,
  tareMemoryRowState,
  type TareMemoryFilter,
  type TareMemoryRow,
} from "./tareLibrary.ts";

type EnvironmentQuery = (target: {
  readonly environmentId: EnvironmentId;
  readonly input: {};
}) => Atom.Atom<unknown>;

/**
 * What the developer does to memory beyond deciding on it: search it, save and forget a
 * preference, see what has gone out of date, and check every store of rules for repeats.
 * `library` is the app's `createTareLibraryEnvironmentAtoms`, re-read after each change.
 */
export function createTareMemoryEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  library: { readonly memory: EnvironmentQuery; readonly attention: EnvironmentQuery },
) {
  const recall = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-memory:recall",
    tag: WS_METHODS.tareMemoryRecall,
    staleTimeMs: 30_000,
    idleTtlMs: 60_000,
  });
  // Each read runs git in every project's repository, so it is kept longer than the lists.
  const stale = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-memory:stale",
    tag: WS_METHODS.tareMemoryStale,
    staleTimeMs: 5 * 60_000,
    idleTtlMs: 10 * 60_000,
  });
  const lint = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-memory:lint",
    tag: WS_METHODS.tareMemoryLint,
    staleTimeMs: 60_000,
    idleTtlMs: 60_000,
  });
  // The server keeps its own answer for ten seconds, so asking sooner changes nothing.
  const coverage = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-library:coverage",
    tag: WS_METHODS.tareLibraryCoverage,
    staleTimeMs: 10_000,
    idleTtlMs: 60_000,
  });
  const reread =
    (...also: ReadonlyArray<EnvironmentQuery>) =>
    (
      target: { readonly environmentId: EnvironmentId },
      registry: { readonly refresh: (atom: Atom.Atom<unknown>) => void },
    ) =>
      Effect.sync(() => {
        for (const query of [library.memory, library.attention, ...also]) {
          registry.refresh(query({ environmentId: target.environmentId, input: {} }));
        }
      });
  return {
    /** What the server ranked for a search; null while it is not asked or has not answered. */
    recalled: (
      environmentId: EnvironmentId,
      input: TareMemoryRecallInput | null,
    ): Atom.Atom<ReadonlyArray<TareMemoryRecalled> | null> =>
      input === null ? NOT_ASKED : recalledResults(recall({ environmentId, input })),
    stale,
    lint,
    coverage,
    remember: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-memory:remember",
      tag: WS_METHODS.tareMemoryRemember,
      onSettled: reread(),
    }),
    // "Still true" drops the entry's pin and archiving retires it, so either can end an entry
    // being out of date: the memory screens decide through these, which ask again what is.
    confirm: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-memory:confirm",
      tag: WS_METHODS.tareLibraryConfirm,
      onSettled: reread(stale),
    }),
    archive: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-memory:archive",
      tag: WS_METHODS.tareLibraryArchive,
      onSettled: reread(stale),
    }),
    link: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-memory:link",
      tag: WS_METHODS.tareLibraryLink,
      onSettled: reread(),
    }),
    unlink: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-memory:unlink",
      tag: WS_METHODS.tareLibraryUnlink,
      onSettled: reread(),
    }),
    forget: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-memory:forget",
      tag: WS_METHODS.tareMemoryForget,
      onSettled: reread(stale),
    }),
    proposePromotions: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-memory:propose-promotions",
      tag: WS_METHODS.tareMemoryProposePromotions,
      onSettled: reread(),
    }),
  };
}

const NOT_ASKED = Atom.make<ReadonlyArray<TareMemoryRecalled> | null>(null);

const recalledResults = Atom.family(
  (
    query: Atom.Atom<
      AsyncResult.AsyncResult<{ readonly results: ReadonlyArray<TareMemoryRecalled> }, unknown>
    >,
  ) => Atom.make((get) => AsyncResult.getOrElse(get(query), () => null)?.results ?? null),
);

/**
 * Where entries apply, as the coverage table's rows have it. A project filter may name several
 * projects, comma-separated: one repository's entries can be filed under its worktrees' names
 * too, and an entry's `projects: [a, b]` line leaves no room for a comma in a name.
 */
export type TareMemoryPlace = TareMemoryFilter | { readonly kind: "tools" };

/**
 * The Memory page's filter: the Library's own, the three that ask what has aged, and the two the
 * coverage table opens.
 */
export type TareMemoryView =
  | TareMemoryPlace
  | { readonly kind: "out-of-date" }
  | { readonly kind: "due" }
  | { readonly kind: "archived" }
  | { readonly kind: "never-read"; readonly within: TareMemoryPlace };

const NEVER_READ_KEY = "never-read:";

export const tareMemoryViewKey = (view: TareMemoryView): string =>
  view.kind === "never-read"
    ? `${NEVER_READ_KEY}${tareMemoryViewKey(view.within)}`
    : view.kind === "out-of-date" ||
        view.kind === "due" ||
        view.kind === "archived" ||
        view.kind === "tools"
      ? view.kind
      : tareMemoryFilterKey(view);

const placeFromKey = (key: string | undefined): TareMemoryPlace =>
  key === "tools" ? { kind: "tools" } : tareMemoryFilterFromKey(key);

export function tareMemoryViewFromKey(key: string | undefined): TareMemoryView {
  if (key === "out-of-date" || key === "due" || key === "archived") return { kind: key };
  if (key?.startsWith(NEVER_READ_KEY)) {
    return { kind: "never-read", within: placeFromKey(key.slice(NEVER_READ_KEY.length)) };
  }
  return placeFromKey(key);
}

/** The projects a project filter names, its repository's own name first. */
export const tareMemoryProjectNames = (project: string) => project.split(",");

/** The project a search is made from: the one the page is filtered to, else none. */
const tareMemoryViewProject = (view: TareMemoryView) =>
  view.kind === "project" ? (tareMemoryProjectNames(view.project)[0] ?? null) : null;

/** Too short to tell from noise: the server is not asked, the page's own filter is enough. */
const RECALL_MIN_LENGTH = 3;

/** The search to send for what is typed, or null when it is not worth one. */
export function tareMemoryRecallInput(query: string | undefined, view: TareMemoryView) {
  const trimmed = (query ?? "").trim();
  return trimmed.length < RECALL_MIN_LENGTH
    ? null
    : { query: trimmed.slice(0, 500), project: tareMemoryViewProject(view) };
}

export const tareMemoryStaleByName = (
  entries: ReadonlyArray<TareMemoryStaleEntry> | null,
): ReadonlyMap<string, TareMemoryStaleEntry> =>
  new Map((entries ?? []).map((entry) => [entry.name, entry]));

/**
 * Whether a row is marked out of date: an entry in force whose files changed since it was saved.
 * One that needs a decision or was set aside shows that state instead.
 */
export const tareMemoryRowOutOfDate = (
  row: TareMemoryRow,
  stale: ReadonlyMap<string, TareMemoryStaleEntry>,
) => row.kind === "entry" && stale.has(row.entry.name) && tareMemoryRowState(row) === "active";

function inView(
  row: TareMemoryRow,
  view: TareMemoryView,
  stale: ReadonlyMap<string, TareMemoryStaleEntry>,
): boolean {
  switch (view.kind) {
    case "out-of-date":
      return row.kind === "entry" && stale.has(row.entry.name);
    case "due":
      return tareMemoryRowState(row) === "review-due";
    case "archived":
      return tareMemoryRowState(row) === "archived";
    case "tools":
      return (row.kind === "entry" ? row.entry : row.proposal).scope === "tool";
    case "project": {
      const item = row.kind === "entry" ? row.entry : row.proposal;
      const names = tareMemoryProjectNames(view.project);
      return item.scope === "project" && item.projects.some((name) => names.includes(name));
    }
    case "never-read": {
      const state = tareMemoryRowState(row);
      return (
        row.kind === "entry" &&
        row.entry.injected === 0 &&
        (state === "active" || state === "review-due") &&
        inView(row, view.within, stale)
      );
    }
    default:
      return filterTareMemoryRows([row], view, "").length > 0;
  }
}

/**
 * The rows the Memory page shows. With a search, what the server ranked comes first, in its
 * order, then whatever else holds every word typed: search covers findings only, so a preference
 * or a waiting proposal is still found by its words.
 */
export function searchTareMemoryRows(input: {
  readonly rows: ReadonlyArray<TareMemoryRow>;
  readonly view: TareMemoryView;
  readonly query: string;
  readonly stale: ReadonlyMap<string, TareMemoryStaleEntry>;
  readonly recalled: ReadonlyArray<TareMemoryRecalled> | null;
}): ReadonlyArray<TareMemoryRow> {
  const shown = input.rows.filter((row) => inView(row, input.view, input.stale));
  if (input.query.trim() === "") return shown;
  const rank = new Map((input.recalled ?? []).map((hit, index) => [hit.name, index]));
  const worded = new Set(filterTareMemoryRows(shown, { kind: "all" }, input.query));
  const rankOf = (row: TareMemoryRow) =>
    row.kind === "entry" ? (rank.get(row.entry.name) ?? null) : null;
  return shown
    .map((row, index) => ({ row, index, rank: rankOf(row) }))
    .filter(({ row, rank: at }) => at !== null || worded.has(row))
    .sort(
      (a, b) =>
        (a.rank ?? Number.POSITIVE_INFINITY) - (b.rank ?? Number.POSITIVE_INFINITY) ||
        a.index - b.index,
    )
    .map(({ row }) => row);
}

/** Only a preference can be forgotten; a finding is archived, so its history stays. */
export const tareMemoryCanForget = (row: TareMemoryRow) =>
  row.kind === "entry" && row.entry.kind === "preference";

/** How many the link picker offers at once. */
export const TARE_MEMORY_LINK_CHOICES = 8;
const LINKABLE_NAME = /^[a-z0-9-]+$/;

/** Links run between findings, and only a name tare can write as `[[name]]` can hold one. */
export const tareMemoryCanLink = (entry: TareMemoryEntry) =>
  entry.kind === "finding" && LINKABLE_NAME.test(entry.name);

/**
 * The findings `from` can still be linked to, for a picker: in force, not itself and not linked
 * already, narrowed to those whose name or claim holds every word typed.
 */
export function tareMemoryLinkChoices(
  entries: ReadonlyArray<TareMemoryEntry>,
  from: TareMemoryEntry,
  query: string,
): ReadonlyArray<TareMemoryEntry> {
  if (!tareMemoryCanLink(from)) return [];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries
    .filter(
      (entry) =>
        tareMemoryCanLink(entry) &&
        entry.name !== from.name &&
        entry.status !== "archived" &&
        entry.supersededBy === null &&
        !from.links.includes(entry.name),
    )
    .filter((entry) => {
      const text = `${entry.name} ${entry.summary}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    .slice(0, TARE_MEMORY_LINK_CHOICES);
}

const TERM_SEPARATOR = /[,\n]/;

/**
 * What the "Remember" form sends, or which field stops it. Terms are typed in one field, split
 * on commas; naming a project keeps the preference to it, and none means everywhere.
 */
export function tareRememberInput(form: {
  readonly text: string;
  readonly terms: string;
  readonly project: string;
}):
  | { readonly ok: true; readonly input: TareMemoryRememberInput }
  | { readonly ok: false; readonly missing: "text" | "terms" } {
  const text = form.text.trim();
  if (text === "") return { ok: false, missing: "text" };
  const when = [
    ...new Set(
      form.terms
        .split(TERM_SEPARATOR)
        .map((term) => term.trim())
        .filter(Boolean),
    ),
  ];
  if (when.length === 0) return { ok: false, missing: "terms" };
  const project = form.project.trim();
  return {
    ok: true,
    input: {
      text,
      when,
      scope: project === "" ? "universal" : "project",
      projects: project === "" ? [] : [project],
      tools: [],
    },
  };
}

/**
 * Saved entries whose files have changed since, as one Needs you row. Copy arrives translated;
 * `open` shows them in the Library.
 */
export function tareStaleNeedsYouDecisions(input: {
  readonly stale: ReadonlyArray<TareMemoryStaleEntry> | null;
  readonly text: (count: number) => string;
  readonly openLabel: string;
  readonly open: () => Promise<unknown>;
}): ReadonlyArray<NeedsYouDecision> {
  const count = input.stale?.length ?? 0;
  if (count === 0) return [];
  const projects = [...new Set((input.stale ?? []).map((entry) => entry.project))];
  return [
    {
      key: "tare-memory:stale",
      kind: "memory",
      where: projects.join(", ") || null,
      text: input.text(count),
      raisedAt: "",
      actions: [{ id: "open", label: input.openLabel, primary: true, run: input.open }],
    },
  ];
}

export const tareMemoryLintIsClean = (report: TareMemoryLintReport) =>
  report.repeatCount === 0 && report.twiceCount === 0 && report.conflictCount === 0;

/** The projects a repeated rule is saved in, for "said in a, b". */
export const tareLintProjects = (entries: ReadonlyArray<TareMemoryLintEntry>) =>
  [...new Set(entries.map((entry) => entry.project).filter(Boolean))].sort();

/** Where one copy of a rule is written down, e.g. `CLAUDE.md · shop`. */
export function tareLintPlace(entry: TareMemoryLintEntry, resolve: M): string {
  const store =
    entry.store === "claude-md"
      ? "CLAUDE.md"
      : entry.store === "finding"
        ? resolve(msg({ context: "something tare learned" })`Finding`)
        : entry.store === "preference"
          ? resolve(msg({ context: "a standing choice tare keeps" })`Preference`)
          : entry.store === "auto-memory (tare)"
            ? resolve(msg("Claude's memory, written by tare"))
            : resolve(msg("Claude's memory"));
  return `${store} · ${entry.project || resolve(msg({ context: "a rule not tied to one project" })`every project`)}`;
}
