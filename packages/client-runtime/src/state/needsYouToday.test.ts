import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { presentThreadShell } from "./models.ts";
import {
  createNeedsYouTodayAtoms,
  DONE_TODAY_LIMIT,
  selectTodayActivity,
  startOfLocalDay,
} from "./needsYouToday.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const environmentId = EnvironmentId.make("environment-1");
const at = (iso: string) => DateTime.makeUnsafe(iso);

function shell(id: string, overrides: Partial<typeof v2ThreadShell> = {}) {
  return presentThreadShell(environmentId, {
    ...v2ThreadShell,
    id: ThreadId.make(id),
    title: id,
    ...overrides,
  });
}

const completed = (
  id: string,
  completedAt: string,
  overrides: Partial<typeof v2ThreadShell> = {},
) =>
  shell(id, {
    latestRunId: RunId.make(`${id}-run`),
    status: "completed",
    latestRunCompletedAt: at(completedAt),
    ...overrides,
  });

const running = (id: string, startedAt: string, overrides: Partial<typeof v2ThreadShell> = {}) =>
  shell(id, {
    latestRunId: RunId.make(`${id}-run`),
    activeRunId: RunId.make(`${id}-run`),
    status: "running",
    latestRunStartedAt: at(startedAt),
    ...overrides,
  });

const pullRequest = (
  state: "open" | "merged",
  mergedAt: string | null,
  source: ThreadPullRequestLink["source"] = "created",
): ThreadPullRequestLink => ({
  host: "github.com",
  repository: "owner/repo",
  number: 7,
  url: "https://github.com/owner/repo/pull/7",
  source,
  linkedAt: "2026-12-20T00:00:00.000Z",
  snapshot: {
    state,
    title: "Done today",
    headBranch: "feat",
    baseBranch: "main",
    isDraft: false,
    updatedAt: null,
    syncedAt: "2026-12-26T00:00:00.000Z",
    mergedAt,
  },
  stack: null,
});

const subagent = {
  rootThreadId: ThreadId.make("root"),
  parentThreadId: ThreadId.make("root"),
  relationshipToParent: "subagent" as const,
};

const dayStart = Date.parse("2026-12-26T00:00:00.000Z");
const ids = (rows: ReadonlyArray<{ readonly thread: { readonly id: string } }>) =>
  rows.map((row) => row.thread.id);

describe("selectTodayActivity", () => {
  it("lists the developer's own conversations at work, longest running first", () => {
    const activity = selectTodayActivity(
      [
        running("newer", "2026-12-26T09:00:00Z"),
        running("older", "2026-12-25T22:00:00Z"),
        running("subagent", "2026-12-26T08:00:00Z", { lineage: subagent }),
        running("step", "2026-12-26T08:00:00Z", {
          lineage: { ...v2ThreadShell.lineage, workflowStep: true },
        }),
        running("archived", "2026-12-26T08:00:00Z", { archivedAt: at("2026-12-26T08:30:00Z") }),
        running("asking", "2026-12-26T08:00:00Z", {
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("asking-request"),
            kind: "user_input",
            createdAt: at("2026-12-26T08:10:00Z"),
          },
        }),
      ],
      dayStart,
    );
    expect(ids(activity.working)).toEqual(["older", "newer"]);
    expect(activity.working[0]!.since).toBe("2026-12-25T22:00:00.000Z");
    expect(activity.done).toEqual([]);
  });

  it("counts a turn that completed at local midnight, not one a millisecond before", () => {
    const activity = selectTodayActivity(
      [
        completed("yesterday", "2026-12-25T23:59:59.999Z"),
        completed("midnight", "2026-12-26T00:00:00.000Z"),
        completed("morning", "2026-12-26T09:00:00Z"),
      ],
      dayStart,
    );
    expect(ids(activity.done)).toEqual(["morning", "midnight"]);
  });

  it("leaves out work that did not finish, and conversations that wait on the developer", () => {
    const activity = selectTodayActivity(
      [
        completed("failed", "2026-12-26T09:00:00Z", { status: "failed" }),
        completed("stopped", "2026-12-26T09:00:00Z", { status: "interrupted" }),
        completed("plan", "2026-12-26T09:00:00Z", { hasActionableProposedPlan: true }),
        completed("subagent", "2026-12-26T09:00:00Z", { lineage: subagent }),
        // Auto-settle stamps threads days after their work ended.
        completed("settled-late", "2026-12-20T09:00:00Z", {
          settledOverride: "settled",
          settledAt: at("2026-12-26T09:00:00Z"),
        }),
        shell("never-ran"),
      ],
      dayStart,
    );
    expect(activity).toEqual({ working: [], done: [] });
  });

  it("says how the work ended only as far as the shell does", () => {
    const activity = selectTodayActivity(
      [
        completed("finished", "2026-12-26T08:00:00Z"),
        completed("settled", "2026-12-26T09:00:00Z", {
          settledOverride: "settled",
          settledAt: at("2026-12-26T09:05:00Z"),
        }),
        completed("merged", "2026-12-25T20:00:00Z", {
          pullRequests: [pullRequest("merged", "2026-12-26T10:00:00Z")],
        }),
        completed("merged-then-more", "2026-12-26T11:00:00Z", {
          pullRequests: [pullRequest("merged", "2026-12-26T10:30:00Z")],
        }),
        completed("merged-last-week", "2026-12-26T07:00:00Z", {
          pullRequests: [pullRequest("merged", "2026-12-19T10:00:00Z")],
        }),
        completed("open", "2026-12-26T06:00:00Z", { pullRequests: [pullRequest("open", null)] }),
        completed("dismissed", "2026-12-25T20:00:00Z", {
          pullRequests: [pullRequest("merged", "2026-12-26T10:00:00Z", "stack-dismissed")],
        }),
      ],
      dayStart,
    );
    expect(activity.done.map((row) => [row.thread.id, row.outcome, row.at])).toEqual([
      ["merged-then-more", "finished", "2026-12-26T11:00:00.000Z"],
      ["merged", "merged", "2026-12-26T10:00:00Z"],
      ["settled", "settled", "2026-12-26T09:00:00.000Z"],
      ["finished", "finished", "2026-12-26T08:00:00.000Z"],
      ["merged-last-week", "finished", "2026-12-26T07:00:00.000Z"],
      ["open", "finished", "2026-12-26T06:00:00.000Z"],
    ]);
  });
});

describe("this device's day", () => {
  const previous = process.env.TZ;
  const originalZone = previous ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  afterEach(() => {
    vi.useRealTimers();
    // On Windows, deleting TZ alone leaves Node using the last assigned zone.
    process.env.TZ = originalZone;
    if (previous === undefined) delete process.env.TZ;
  });

  it("starts at midnight in the device's time zone, across a daylight saving change", () => {
    const now = Date.parse("2026-12-26T09:30:00Z");
    process.env.TZ = "America/Los_Angeles";
    expect(startOfLocalDay(now)).toBe(Date.parse("2026-12-26T08:00:00Z"));
    process.env.TZ = "Pacific/Auckland";
    expect(startOfLocalDay(now)).toBe(Date.parse("2026-12-25T11:00:00Z"));
    process.env.TZ = "Asia/Kolkata";
    expect(startOfLocalDay(now)).toBe(Date.parse("2026-12-25T18:30:00Z"));
    // Clocks went forward at 02:00 that morning, so the day is 23 hours old at local midnight's end.
    process.env.TZ = "America/New_York";
    expect(startOfLocalDay(Date.parse("2026-03-08T20:00:00Z"))).toBe(
      Date.parse("2026-03-08T05:00:00Z"),
    );
  });

  it("calls the same turn done today in one zone and yesterday in another", () => {
    const now = Date.parse("2026-12-26T09:30:00Z");
    const threads = [completed("evening", "2026-12-26T07:00:00Z")];
    process.env.TZ = "America/Los_Angeles";
    expect(ids(selectTodayActivity(threads, startOfLocalDay(now)).done)).toEqual([]);
    process.env.TZ = "Pacific/Auckland";
    expect(ids(selectTodayActivity(threads, startOfLocalDay(now)).done)).toEqual(["evening"]);
  });

  it("cuts the list at its limit, keeps rows that did not change, and empties at midnight", () => {
    process.env.TZ = "America/Los_Angeles";
    vi.useFakeTimers({ now: Date.parse("2026-12-27T07:59:00Z") });
    const done = Array.from({ length: DONE_TODAY_LIMIT + 3 }, (_, index) =>
      completed(`done-${index}`, `2026-12-26T20:00:00.${String(index).padStart(3, "0")}Z`),
    );
    const shells = Atom.make([...done, running("busy", "2026-12-27T07:30:00Z")]);
    const { todayAtom } = createNeedsYouTodayAtoms({
      threadShellsAtom: shells,
      projectAtom: () => Atom.make({ title: "tare" }),
    });
    const registry = AtomRegistry.make();
    const unmount = registry.mount(todayAtom);
    const first = registry.get(todayAtom);
    expect(first.doneCount).toBe(DONE_TODAY_LIMIT + 3);
    expect(first.done).toHaveLength(DONE_TODAY_LIMIT);
    expect(first.done[0]).toMatchObject({
      title: `done-${DONE_TODAY_LIMIT + 2}`,
      projectTitle: "tare",
      outcome: "finished",
    });
    expect(first.working).toMatchObject([{ title: "busy", since: "2026-12-27T07:30:00.000Z" }]);

    registry.set(shells, [...done, completed("busy", "2026-12-27T07:59:30Z")]);
    const second = registry.get(todayAtom);
    expect(second.working).toEqual([]);
    expect(second.done[0]!.title).toBe("busy");
    expect(second.done[1]).toBe(first.done[0]);

    vi.advanceTimersByTime(60_000);
    expect(registry.get(todayAtom)).toEqual({ working: [], done: [], doneCount: 0 });
    unmount();
    registry.dispose();
  });

  it("reads the day from the clock when the midnight timer never ran", () => {
    process.env.TZ = "America/Los_Angeles";
    vi.useFakeTimers({ now: Date.parse("2026-12-27T02:00:00Z") });
    const yesterday = completed("yesterday", "2026-12-26T20:00:00Z");
    const shells = Atom.make([yesterday]);
    let wake = () => {};
    const { todayAtom } = createNeedsYouTodayAtoms({
      threadShellsAtom: shells,
      projectAtom: () => Atom.make(null),
      onWake: (listener) => {
        wake = listener;
        return () => {};
      },
    });
    const registry = AtomRegistry.make();
    const unmount = registry.mount(todayAtom);
    expect(registry.get(todayAtom).doneCount).toBe(1);

    // The device slept across midnight: the clock moved, the timer did not fire.
    vi.setSystemTime(Date.parse("2026-12-27T16:00:00Z"));
    wake();
    expect(registry.get(todayAtom).doneCount).toBe(0);

    vi.setSystemTime(Date.parse("2026-12-28T16:00:00Z"));
    registry.set(shells, [yesterday, completed("today", "2026-12-28T15:00:00Z")]);
    expect(registry.get(todayAtom).done.map((row) => row.title)).toEqual(["today"]);
    unmount();
    registry.dispose();
  });
});
