// oxlint-disable effecttsgo/global-date -- relative labels default to the wall clock.
import type { TareLesson, TareSkillDraftSummary } from "@t3tools/contracts/tare/learning";
import type {
  TareMemoryEntry,
  TareMemoryList,
  TareProjectTitles,
  TareProposal,
} from "@t3tools/contracts/tareLibrary";
import { msg, type M } from "gt-i18n";

import { formatRelativeElapsed } from "../relativeTime.ts";
import { tareWhere } from "./tareLibrary.ts";

export type TareRecentKind = "finding" | "preference" | "trait" | "lesson" | "draft";

export type TareRecentState =
  | "waiting"
  | "kept"
  | "rejected"
  | "archived"
  | "disputed"
  | "replaced";

export type TareRecentOrigin = "learner" | "conversation" | "orchestrator" | "you";

/**
 * When an item was learned, as exactly as its file says: a proposal carries the second, a finding
 * the day it was kept, a preference only the month. `atMs` is the start of that span.
 */
export interface TareRecentWhen {
  readonly precision: "instant" | "day" | "month";
  readonly atMs: number;
}

/** The Library page an item is managed on, and its row key there. */
export interface TareRecentTarget {
  readonly page: "memory" | "you" | "learning";
  readonly item: string;
}

export interface TareRecentRow {
  readonly key: string;
  readonly kind: TareRecentKind;
  readonly text: string;
  /** Where it is put in front of a prompt; null when the data does not say. */
  readonly where: {
    readonly scope: string;
    readonly projects: ReadonlyArray<string>;
    readonly tools: ReadonlyArray<string>;
  } | null;
  readonly state: TareRecentState | null;
  readonly origin: TareRecentOrigin | null;
  readonly when: TareRecentWhen | null;
  readonly target: TareRecentTarget;
}

export const TARE_RECENT_LIMIT = 20;
/** How many rows the feed shows before it is asked for the rest. */
export const TARE_RECENT_COLLAPSED = 5;

const DAY_MS = 86_400_000;

function whenFromDay(stamp: string | null): TareRecentWhen | null {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(stamp ?? "");
  if (match === null) return null;
  const month = Number(match[2]);
  const day = Number(match[3] ?? "1");
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return {
    precision: match[3] === undefined ? "month" : "day",
    atMs: Date.UTC(Number(match[1]), month - 1, day),
  };
}

function whenFromIso(stamp: string | undefined): TareRecentWhen | null {
  const atMs = stamp === undefined ? Number.NaN : Date.parse(stamp);
  return Number.isNaN(atMs) ? null : { precision: "instant", atMs };
}

const PROPOSAL_ORIGINS: Readonly<Record<string, TareRecentOrigin>> = {
  learner: "learner",
  session: "conversation",
  orchestrator: "orchestrator",
  person: "you",
};

// A kept entry's `source` is free text; these are the three shapes tare itself writes.
function entryOrigin(source: string): TareRecentOrigin | null {
  if (source.startsWith("session ")) return "conversation";
  if (source === "saved from Tare3") return "you";
  // `repo@sha subject`: the learner kept it from a fix commit.
  if (/^[^\s@]+@[0-9a-f]{7,40}(\s|$)/.test(source)) return "learner";
  return null;
}

function entryState(entry: TareMemoryEntry): TareRecentState {
  if (entry.status === "archived") return "archived";
  if (entry.supersededBy !== null) return "replaced";
  return entry.status === "contested" ? "disputed" : "kept";
}

const LESSON_STATES: Readonly<Record<string, TareRecentState>> = {
  proposed: "waiting",
  accepted: "kept",
  rejected: "rejected",
};

function proposalRow(proposal: TareProposal): TareRecentRow | null {
  // A replacement, a dispute and a link change what is kept; they teach nothing new.
  if (proposal.kind !== "finding" && proposal.kind !== "preference") return null;
  const item = `proposal:${proposal.id}`;
  return {
    key: item,
    kind: proposal.trait === undefined ? proposal.kind : "trait",
    text: proposal.text,
    where: { scope: proposal.scope, projects: proposal.projects, tools: proposal.tools },
    state: "waiting",
    origin: PROPOSAL_ORIGINS[proposal.by] ?? null,
    when: proposal.at > 0 ? { precision: "instant", atMs: proposal.at * 1000 } : null,
    target: { page: proposal.trait === undefined ? "memory" : "you", item },
  };
}

function entryRow(entry: TareMemoryEntry): TareRecentRow {
  const item = `entry:${entry.name}`;
  return {
    key: item,
    kind: entry.trait === undefined ? entry.kind : "trait",
    text: entry.summary || entry.name,
    where: { scope: entry.scope, projects: entry.projects, tools: entry.tools },
    state: entryState(entry),
    origin: entryOrigin(entry.source),
    when: whenFromDay(entry.savedOn),
    target: { page: entry.trait === undefined ? "memory" : "you", item },
  };
}

function lessonRow(lesson: TareLesson): TareRecentRow {
  const item = `lesson:${lesson.number}`;
  return {
    key: item,
    kind: "lesson",
    text: lesson.rule,
    // A lesson is feedback said to apply everywhere: accepting it edits the global CLAUDE.md.
    where: { scope: "universal", projects: [], tools: [] },
    state: LESSON_STATES[lesson.status] ?? null,
    origin: "learner",
    // The learner's state keeps no time for a lesson.
    when: null,
    target: { page: "learning", item },
  };
}

function draftRow(draft: TareSkillDraftSummary): TareRecentRow {
  const item = `draft:${draft.name}`;
  return {
    key: item,
    kind: "draft",
    text: draft.description === "" ? draft.name : `${draft.name}: ${draft.description}`,
    where: null,
    // Only drafts nobody has decided are listed: an accepted one is a skill, a rejected one is gone.
    state: "waiting",
    origin: "learner",
    when: whenFromIso(draft.draftedAt),
    target: { page: "learning", item },
  };
}

const rowProjects = (row: TareRecentRow) =>
  row.where?.scope === "project" ? row.where.projects : [];

export interface TareRecentFeed {
  /** The newest `limit` rows that pass the filter. */
  readonly rows: ReadonlyArray<TareRecentRow>;
  /** How many more pass the filter and were cut. */
  readonly more: number;
  /** Every project something was learned for, most first: the filter's choices. */
  readonly projects: ReadonlyArray<string>;
  /** The project the rows are narrowed to: the one asked for while it is still a choice. */
  readonly project: string | null;
}

/**
 * What tare learned or proposed lately, across memory, lessons and skill drafts, newest first.
 * A row with no time it can stand behind goes last, in the order its own list gives; `project`
 * keeps the rows put in front of prompts in that project.
 */
export function tareRecentFeed(input: {
  readonly memory: TareMemoryList;
  readonly lessons: ReadonlyArray<TareLesson>;
  readonly drafts: ReadonlyArray<TareSkillDraftSummary>;
  readonly project?: string | null;
  readonly limit?: number;
}): TareRecentFeed {
  const all: TareRecentRow[] = [
    ...input.memory.proposals.flatMap((proposal) => proposalRow(proposal) ?? []),
    ...input.memory.entries.map(entryRow),
    ...input.drafts.map(draftRow),
    // Lessons are stored oldest first.
    ...input.lessons.map(lessonRow).reverse(),
  ];
  const counts = new Map<string, number>();
  for (const row of all) {
    for (const project of rowProjects(row)) counts.set(project, (counts.get(project) ?? 0) + 1);
  }
  const asked = input.project ?? null;
  const project = asked !== null && counts.has(asked) ? asked : null;
  const shown = (project === null ? all : all.filter((row) => rowProjects(row).includes(project)))
    .map((row, index) => ({ row, index }))
    .sort(
      (a, b) =>
        (b.row.when?.atMs ?? Number.NEGATIVE_INFINITY) -
          (a.row.when?.atMs ?? Number.NEGATIVE_INFINITY) || a.index - b.index,
    )
    .map(({ row }) => row);
  const limit = input.limit ?? TARE_RECENT_LIMIT;
  return {
    rows: shown.slice(0, limit),
    more: Math.max(0, shown.length - limit),
    projects: [...counts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name),
    project,
  };
}

export function tareRecentKindLabel(kind: TareRecentKind, resolve: M): string {
  switch (kind) {
    case "finding":
      return resolve(msg({ context: "kind of memory, something tare learned" })`finding`);
    case "preference":
      return resolve(msg({ context: "kind of memory, a standing choice tare keeps" })`preference`);
    case "trait":
      return resolve(msg({ context: "kind of memory, something true of the developer" })`trait`);
    case "lesson":
      return resolve(msg({ context: "a rule tare would add to CLAUDE.md" })`lesson`);
    case "draft":
      return resolve(msg({ context: "a skill tare drafted" })`skill draft`);
  }
}

export function tareRecentStateLabel(state: TareRecentState, resolve: M): string {
  switch (state) {
    case "waiting":
      return resolve(msg({ context: "lesson state" })`waiting for you`);
    case "kept":
      return resolve(msg({ context: "memory state, the developer accepted it" })`kept`);
    case "rejected":
      return resolve(msg({ context: "lesson state" })`rejected`);
    case "archived":
      return resolve(msg({ context: "memory state" })`archived`);
    case "disputed":
      return resolve(msg({ context: "memory state, a session saw it fail" })`disputed`);
    case "replaced":
      return resolve(msg({ context: "memory state, another entry took its place" })`replaced`);
  }
}

const monthFormatters = new Map<string, Intl.DateTimeFormat>();

function formatMonth(atMs: number, locale: string | undefined): string {
  const key = locale ?? "";
  let formatter = monthFormatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    monthFormatters.set(key, formatter);
  }
  return formatter.format(atMs);
}

/**
 * How long ago, no finer than the item's own time: "3h ago" for a proposal, "today" or "4d ago"
 * for a day, "this month" or "Nov 2026" for a month.
 */
export function tareRecentWhenLabel(
  when: TareRecentWhen,
  resolve: M,
  nowMs: number = Date.now(),
  locale?: string,
): string {
  if (when.precision === "instant") {
    return formatRelativeElapsed(Math.max(0, nowMs - when.atMs), resolve).label;
  }
  // Days and months are written in UTC, so they are counted there.
  const now = new Date(nowMs);
  if (when.precision === "month") {
    return when.atMs >= Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
      ? resolve(msg({ context: "when something was learned" })`this month`)
      : formatMonth(when.atMs, locale);
  }
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.round((today - when.atMs) / DAY_MS);
  return days < 1
    ? resolve(msg({ context: "when something was learned" })`today`)
    : formatRelativeElapsed(days * DAY_MS, resolve).label;
}

/** Where a row applies, e.g. `Everywhere` or `shop, api`; "" when the data does not say. */
export const tareRecentWhereLabel = (
  row: TareRecentRow,
  resolve: M,
  titles?: TareProjectTitles,
): string =>
  row.where === null
    ? ""
    : tareWhere(row.where.scope, row.where.projects, row.where.tools, resolve, titles);

/**
 * A row's quiet line: where it applies and when, as known. A state is said only when it is one a
 * reader would not assume; waiting is `tareRecentWaitingLabel`'s, to be drawn as a marker.
 */
export function tareRecentRowLine(
  row: TareRecentRow,
  resolve: M,
  nowMs: number = Date.now(),
  locale?: string,
  titles?: TareProjectTitles,
): string {
  return [
    tareRecentWhereLabel(row, resolve, titles),
    row.state === null || row.state === "kept" || row.state === "waiting"
      ? ""
      : tareRecentStateLabel(row.state, resolve),
    row.when === null ? "" : tareRecentWhenLabel(row.when, resolve, nowMs, locale),
  ]
    .filter((piece) => piece !== "")
    .join(" · ");
}

/** The marker on a row that waits on the developer; "" on every other row. */
export const tareRecentWaitingLabel = (row: TareRecentRow, resolve: M): string =>
  row.state === "waiting" ? tareRecentStateLabel("waiting", resolve) : "";

/**
 * Where the rows with no time begin, for a divider over them: they sort last, and without one
 * they read as the oldest. -1 when none has a time or all do.
 */
export function tareRecentUndatedFrom(rows: ReadonlyArray<TareRecentRow>): number {
  const index = rows.findIndex((row) => row.when === null);
  return index > 0 ? index : -1;
}

export const tareRecentUndatedLabel = (resolve: M): string =>
  resolve(msg({ context: "divider over learned items that carry no date" })`Undated`);

/** What the feed says under its rows when it was cut; "" when nothing was. */
export const tareRecentMoreLine = (feed: TareRecentFeed, resolve: M): string =>
  feed.more === 0
    ? ""
    : resolve(
        msg`Showing the newest ${{ shown: feed.rows.length }} of ${{ total: feed.rows.length + feed.more }}.`,
      );

export const tareRecentTitle = (resolve: M): string =>
  resolve(
    msg({ context: "heading, the newest things tare learned or proposed" })`Recently learned`,
  );

export const tareRecentAllProjects = (resolve: M): string =>
  resolve(msg({ context: "filter choice, no project filter" })`All projects`);

/** The button under a feed longer than `TARE_RECENT_COLLAPSED`; "" when there is nothing to fold. */
export function tareRecentToggleLabel(feed: TareRecentFeed, expanded: boolean, resolve: M): string {
  const hidden = feed.rows.length - TARE_RECENT_COLLAPSED;
  if (hidden <= 0) return "";
  return expanded
    ? resolve(msg({ context: "button, collapses a list" })`Show fewer`)
    : resolve(msg({ context: "button, shows the rest of a list" })`Show ${{ count: hidden }} more`);
}
