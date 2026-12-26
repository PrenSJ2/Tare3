// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- "today" is this device's calendar day, and the list rolls over at its midnight outside an Effect runtime.
import { type ScopedProjectRef, type ScopedThreadRef } from "@t3tools/contracts/environment";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural, type M } from "gt-i18n";

import { threadKey } from "./entities.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { isThreadWorking } from "./threadInbox.ts";

/** Done today shows this many; the rest are counted, not listed. */
export const DONE_TODAY_LIMIT = 20;

/**
 * How a conversation's work ended, as far as its shell says: its last turn completed, it was
 * settled as well, or a pull request it is linked to merged today.
 */
export type DoneTodayOutcome = "finished" | "settled" | "merged";

export interface WorkingNowThread {
  readonly thread: EnvironmentThreadShell;
  /** When the work under way started, as an ISO stamp; null when the shell does not say. */
  readonly since: string | null;
}

export interface DoneTodayThread {
  readonly thread: EnvironmentThreadShell;
  /** When the work ended, as an ISO stamp. */
  readonly at: string;
  readonly outcome: DoneTodayOutcome;
}

export interface TodayActivity {
  /** Longest running first; those without a start time last. */
  readonly working: ReadonlyArray<WorkingNowThread>;
  /** Newest first, uncut. */
  readonly done: ReadonlyArray<DoneTodayThread>;
}

/** Midnight at the start of `nowMs`'s calendar day in this device's time zone, as epoch ms. */
export function startOfLocalDay(nowMs: number): number {
  const now = new Date(nowMs);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function startOfNextLocalDay(nowMs: number): number {
  const now = new Date(nowMs);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
}

/** The conversations a thread list shows as rows of their own: no subagents, side chats, workflow steps or delegated tasks. */
function isOwnConversation(thread: EnvironmentThreadShell): boolean {
  return (
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    isListedThreadLineage(thread.lineage) &&
    thread.delegatedFrom === null
  );
}

function workingSince(thread: EnvironmentThreadShell): string | null {
  return (
    thread.runtime?.activityStartedAt ??
    thread.latestRun?.startedAt ??
    thread.latestRun?.requestedAt ??
    null
  );
}

function waitsOnDeveloper(thread: EnvironmentThreadShell): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null ||
    (thread.pendingGuestMessageCount ?? 0) > 0 ||
    thread.hasActionableProposedPlan
  );
}

/** The newest merge among the pull requests the thread still shows, as epoch ms and its stamp. */
function latestMerge(thread: EnvironmentThreadShell): { at: string; atMs: number } | null {
  let latest: { at: string; atMs: number } | null = null;
  for (const link of thread.pullRequests) {
    if (link.source === "stack-dismissed" || link.snapshot?.state !== "merged") continue;
    const at = link.snapshot.mergedAt;
    if (at == null) continue;
    const atMs = Date.parse(at);
    if (!Number.isNaN(atMs) && (latest === null || atMs > latest.atMs)) latest = { at, atMs };
  }
  return latest;
}

/**
 * What ended a resting conversation's work on or after `dayStartMs`: its last turn completing,
 * or a linked pull request merging, whichever is later, and the outcome names the one `at`
 * reports. A turn that failed or was stopped did not finish anything, and settling alone has no
 * place here: threads auto-settle days after their work ended.
 */
function doneSince(thread: EnvironmentThreadShell, dayStartMs: number): DoneTodayThread | null {
  const run = thread.latestRun;
  const completedAt = run?.status === "completed" ? run.completedAt : null;
  const completed =
    completedAt != null && Date.parse(completedAt) >= dayStartMs
      ? { at: completedAt, atMs: Date.parse(completedAt) }
      : null;
  const latest = latestMerge(thread);
  const merged = latest !== null && latest.atMs >= dayStartMs ? latest : null;
  const ended = merged !== null && (completed === null || merged.atMs >= completed.atMs);
  const at = ended ? merged.at : completed?.at;
  if (at === undefined) return null;
  return {
    thread,
    at,
    outcome: ended ? "merged" : thread.settledOverride === "settled" ? "settled" : "finished",
  };
}

/**
 * The developer's conversations at work now, and those whose work ended on or after
 * `dayStartMs`. A conversation waiting on the developer is in neither: Needs you lists it.
 */
export function selectTodayActivity(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  dayStartMs: number,
): TodayActivity {
  const working: Array<WorkingNowThread & { readonly sinceMs: number }> = [];
  const done: Array<DoneTodayThread & { readonly atMs: number }> = [];
  for (const thread of threads) {
    if (!isOwnConversation(thread)) continue;
    if (isThreadWorking(thread)) {
      const since = workingSince(thread);
      const sinceMs = since === null ? Number.NaN : Date.parse(since);
      working.push({ thread, since, sinceMs: Number.isNaN(sinceMs) ? Infinity : sinceMs });
      continue;
    }
    if (waitsOnDeveloper(thread)) continue;
    const entry = doneSince(thread, dayStartMs);
    if (entry !== null) done.push({ ...entry, atMs: Date.parse(entry.at) });
  }
  return {
    working: working
      .sort((left, right) => left.sinceMs - right.sinceMs)
      .map(({ thread, since }) => ({ thread, since })),
    done: done
      .sort((left, right) => right.atMs - left.atMs)
      .map(({ thread, at, outcome }) => ({ thread, at, outcome })),
  };
}

interface TodayRowBase {
  readonly key: string;
  readonly thread: ScopedThreadRef;
  readonly title: string;
  readonly projectTitle: string | null;
}

export type WorkingNowRow = TodayRowBase & { readonly since: string | null };
export type DoneTodayRow = TodayRowBase & {
  readonly at: string;
  readonly outcome: DoneTodayOutcome;
};

export interface NeedsYouToday {
  readonly working: ReadonlyArray<WorkingNowRow>;
  /** The newest `DONE_TODAY_LIMIT`. */
  readonly done: ReadonlyArray<DoneTodayRow>;
  /** Every conversation done today, listed or not. */
  readonly doneCount: number;
}

const sameBase = (left: TodayRowBase, right: TodayRowBase) =>
  left.key === right.key && left.title === right.title && left.projectTitle === right.projectTitle;
const sameWorking = (left: WorkingNowRow, right: WorkingNowRow) =>
  sameBase(left, right) && left.since === right.since;
const sameDone = (left: DoneTodayRow, right: DoneTodayRow) =>
  sameBase(left, right) && left.at === right.at && left.outcome === right.outcome;

/** `next` with each row that `previous` already holds swapped for it, and `previous` itself when nothing moved. */
function reuseRows<Row extends TodayRowBase>(
  previous: ReadonlyArray<Row>,
  next: ReadonlyArray<Row>,
  same: (left: Row, right: Row) => boolean,
): ReadonlyArray<Row> {
  const held = new Map(previous.map((row) => [row.key, row]));
  const reused = next.map((row) => {
    const old = held.get(row.key);
    return old !== undefined && same(old, row) ? old : row;
  });
  return reused.length === previous.length && reused.every((row, index) => row === previous[index])
    ? previous
    : reused;
}

/**
 * Working now and Done today for the Needs you page, from thread shells alone: no traffic. It
 * derives once per shell change, at this device's midnight and when `onWake` fires, never per
 * render. `onWake` is the client's "the app is in front again" signal.
 */
export function createNeedsYouTodayAtoms(input: {
  readonly threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly projectAtom: (ref: ScopedProjectRef) => Atom.Atom<{ readonly title: string } | null>;
  readonly onWake?: (wake: () => void) => () => void;
  readonly now?: () => number;
}) {
  const now = input.now ?? Date.now;
  // Timers stand still while the device sleeps and know nothing of a time zone change, so this
  // only wakes an idle page: the day itself is read from the clock on every derivation.
  const dayWakeAtom = Atom.make((get) => {
    const at = now();
    const timer = setTimeout(() => get.refreshSelf(), startOfNextLocalDay(at) - at);
    get.addFinalizer(() => clearTimeout(timer));
    const stop = input.onWake?.(() => {
      if (startOfLocalDay(now()) !== startOfLocalDay(at)) get.refreshSelf();
    });
    if (stop !== undefined) get.addFinalizer(stop);
    return at;
  }).pipe(Atom.withLabel("needs-you-day-wake"));

  let previous: NeedsYouToday = { working: [], done: [], doneCount: 0 };
  const todayAtom = Atom.make((get): NeedsYouToday => {
    get(dayWakeAtom);
    const activity = selectTodayActivity(get(input.threadShellsAtom), startOfLocalDay(now()));
    const base = (thread: EnvironmentThreadShell): TodayRowBase => {
      const ref = { environmentId: thread.environmentId, threadId: thread.id };
      return {
        key: threadKey(ref),
        thread: ref,
        title: thread.title,
        projectTitle:
          get(
            input.projectAtom({ environmentId: thread.environmentId, projectId: thread.projectId }),
          )?.title ?? null,
      };
    };
    const working = reuseRows(
      previous.working,
      activity.working.map(({ thread, since }) => ({ ...base(thread), since })),
      sameWorking,
    );
    const done = reuseRows(
      previous.done,
      activity.done
        .slice(0, DONE_TODAY_LIMIT)
        .map(({ thread, at, outcome }) => ({ ...base(thread), at, outcome })),
      sameDone,
    );
    if (
      working === previous.working &&
      done === previous.done &&
      activity.done.length === previous.doneCount
    ) {
      return previous;
    }
    previous = { working, done, doneCount: activity.done.length };
    return previous;
  }).pipe(Atom.withLabel("needs-you-today"));

  return { todayAtom };
}

/** The page's three lists, as its pills name them. */
export type NeedsYouList = "waiting" | "working" | "done";

/** "2 need you", "3 working", "5 done today". */
export function needsYouPillLabels(
  counts: Readonly<Record<NeedsYouList, number>>,
  resolve: M,
): Record<NeedsYouList, string> {
  const { waiting, working, done } = counts;
  return {
    waiting: resolve(
      msg`${plural(
        { count: waiting },
        {
          one: part`${{ count: waiting }} needs you`,
          other: part`${{ count: waiting }} need you`,
        },
      )}`,
    ),
    working: resolve(
      msg`${plural(
        { count: working },
        {
          one: part`${{ count: working }} working`,
          other: part`${{ count: working }} working`,
        },
      )}`,
    ),
    done: resolve(
      msg`${plural(
        { count: done },
        { one: part`${{ count: done }} done today`, other: part`${{ count: done }} done today` },
      )}`,
    ),
  };
}

/**
 * For a screen that cannot scroll to a list: a pill shows its list alone. The pick lapses when
 * that list empties, so the screen never shows nothing; the screen then drops the pick, so a
 * list that refills does not bring an old filter back.
 */
export function needsYouShownList(
  picked: NeedsYouList | null,
  counts: Readonly<Record<NeedsYouList, number>>,
): NeedsYouList | null {
  return picked !== null && counts[picked] > 0 ? picked : null;
}

export const WORKING_NOW_HEADING = msg({
  context: "section heading, conversations with a turn in progress",
})`Working now`;
export const DONE_TODAY_HEADING = msg({
  context: "section heading, conversations whose work finished since midnight",
})`Done today`;

export function doneTodayOutcomeLabel(outcome: DoneTodayOutcome, resolve: M): string {
  switch (outcome) {
    case "merged":
      return resolve(msg({ context: "how a conversation's work ended" })`Pull request merged`);
    case "settled":
      return resolve(msg({ context: "how a conversation's work ended" })`Settled`);
    case "finished":
      return resolve(msg({ context: "how a conversation's work ended" })`Finished`);
  }
}

/** "3 more", under a Done today list cut at its limit. */
export function doneTodayMoreLabel(count: number, resolve: M): string {
  return resolve(
    msg({ context: "conversations done today that the list does not show" })`${plural(
      { count },
      { one: part`${{ count }} more`, other: part`${{ count }} more` },
    )}`,
  );
}
