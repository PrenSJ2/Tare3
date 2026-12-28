import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  IssueTrackerKind,
  type IssueListEntry,
  type IssueState,
  type ThreadIssueLink,
} from "@t3tools/contracts/issue";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  applyThreadMark,
  createTicketListingReloadGate,
  bindDraftThreadMark,
  groupProjectTickets,
  isOrchestratorThread,
  isTicketStalled,
  localTicketPath,
  ORCHESTRATOR_LABEL,
  ORCHESTRATOR_THREAD_TAG,
  orchestratorChildren,
  orchestratorChildRows,
  orchestratorChildTitle,
  threadDisplayTitle,
  summarizeProjectTickets,
  ticketColumn,
  ticketNextState,
  ticketStartState,
  ticketStateBesideColumn,
  withDraftThreadMark,
  type DraftThreadMark,
  type PendingThreadMark,
  type ThreadMarkEffects,
} from "./tickets.ts";

const LOCAL_STATES: ReadonlyArray<IssueState> = [
  { category: "open", name: "Backlog" },
  { category: "open", name: "Ready" },
  { category: "open", name: "In progress" },
  { category: "open", name: "Review" },
  { category: "closed", name: "Done", closeReason: "completed" },
  { category: "closed", name: "Won't do", closeReason: "not planned" },
];

const ticket = (
  key: string,
  state: IssueState,
  options: { tracker?: string; projectId?: string } = {},
): IssueListEntry => ({
  tracker: IssueTrackerKind.make(options.tracker ?? "github"),
  host: options.tracker === "local" ? "local" : "github.com",
  scope: options.tracker === "local" ? "tickets" : "acme/app",
  key,
  displayKey: `#${key}`,
  title: `Ticket ${key}`,
  url: `https://github.com/acme/app/issues/${key}`,
  author: null,
  state,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  closedAt: null,
  assignees: [],
  labels: [],
  commentCount: 0,
  projectId: ProjectId.make(options.projectId ?? "p1"),
  projectTitle: "app",
});

const link = (entry: IssueListEntry): ThreadIssueLink => ({
  tracker: entry.tracker,
  host: entry.host,
  scope: entry.scope,
  key: entry.key,
  projectId: entry.projectId,
  url: entry.url,
  source: "manual",
  linkedAt: "2026-12-01T00:00:00.000Z",
  displayKey: entry.displayKey,
  title: entry.title,
});

const thread = (id: string, issues: ThreadIssueLink[] = [], tags: string[] = []) => ({
  id,
  issues,
  source: { tags },
});

const open: IssueState = { category: "open", name: "Open" };

describe("ticketColumn", () => {
  it.each([
    [LOCAL_STATES[0]!, false, "backlog"],
    [LOCAL_STATES[1]!, true, "ready"],
    [LOCAL_STATES[2]!, false, "inProgress"],
    [LOCAL_STATES[3]!, false, "review"],
    [LOCAL_STATES[5]!, true, "done"],
    [{ category: "open", name: "In Review" }, false, "review"],
    // A git host's plain open issue: started once a conversation is linked to it.
    [open, false, "backlog"],
    [open, true, "inProgress"],
    [null, true, "inProgress"],
  ] as const)("%o with conversations=%s is %s", (state, hasConversations, column) => {
    expect(ticketColumn(state, hasConversations)).toBe(column);
  });
});

describe("ticketStateBesideColumn", () => {
  it("names a tracker's state only where it says more than the column", () => {
    expect(ticketStateBesideColumn(LOCAL_STATES[0]!, "backlog")).toBeNull();
    expect(ticketStateBesideColumn(LOCAL_STATES[2]!, "inProgress")).toBeNull();
    expect(ticketStateBesideColumn({ category: "open", name: "Triage" }, "backlog")).toBe("Triage");
    expect(ticketStateBesideColumn(open, "backlog")).toBe("Open");
  });
});

describe("ticketStartState", () => {
  it("moves a waiting local ticket to In progress and leaves a started one alone", () => {
    expect(ticketStartState(LOCAL_STATES[0]!, LOCAL_STATES)).toBe("In progress");
    expect(ticketStartState(LOCAL_STATES[1]!, LOCAL_STATES)).toBe("In progress");
    expect(ticketStartState(LOCAL_STATES[3]!, LOCAL_STATES)).toBeNull();
    expect(ticketStartState(LOCAL_STATES[4]!, LOCAL_STATES)).toBeNull();
  });

  it("leaves an issue whose tracker has no in-progress state where it is", () => {
    expect(ticketStartState(open, [open, { category: "closed", name: "Closed" }])).toBeNull();
  });
});

describe("what the orchestrator started", () => {
  const shell = (id: string, parent: string | null, patch: object = {}) => ({
    environmentId: "e1",
    id,
    title: id,
    archivedAt: null,
    updatedAt: `2026-12-0${id.length}T00:00:00.000Z`,
    lineage: { parentThreadId: parent },
    source: { tags: [ORCHESTRATOR_THREAD_TAG], pendingRuntimeRequest: null },
    issues: [] as ThreadIssueLink[],
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    ...patch,
  });

  it("is told from the orchestrator by its parent, though it carries the same tag", () => {
    const orchestrator = shell("o", null);
    const child = shell("child", "o");
    expect(isOrchestratorThread(orchestrator)).toBe(true);
    expect(isOrchestratorThread(child)).toBe(false);
    expect(threadDisplayTitle(orchestrator, null)).toBe(ORCHESTRATOR_LABEL);
    const others = [child, shell("gone", "o", { archivedAt: "x" }), shell("elsewhere", "other")];
    expect(orchestratorChildren(orchestrator, others).map((t) => t.id)).toEqual(["child"]);
  });

  it("drops a number that is the orchestrator's own and keeps a ticket's", () => {
    const issue = link(ticket("872", open));
    expect(orchestratorChildTitle({ title: "#43 Fix #872: pin the input", issues: [issue] })).toBe(
      "Fix #872: pin the input",
    );
    expect(orchestratorChildTitle({ title: "#872 Pin the input", issues: [issue] })).toBe(
      "#872 Pin the input",
    );
    expect(orchestratorChildTitle({ title: "#74 Warm-up warms a copy", issues: [] })).toBe(
      "Warm-up warms a copy",
    );
    expect(orchestratorChildTitle({ title: "Review #932", issues: [] })).toBe("Review #932");
    expect(threadDisplayTitle(shell("c", "o", { title: "#7 Research" }), shell("o", null))).toBe(
      "Research",
    );
  });

  it("sits under its ticket, moving it only while live, or with the orchestrator", () => {
    const waiting = ticket("1", open);
    const worked = ticket("2", open);
    const done = shell("done", "o", { issues: [link(waiting)] });
    const busy = shell("busy", "o", { issues: [link(worked)] });
    const review = shell("review", "o");
    const grouped = groupProjectTickets({
      entries: [waiting, worked],
      threads: [shell("o", null)],
      delegated: { threads: [done, busy, review], live: (thread) => thread === busy },
    });
    expect(grouped.delegated).toEqual([review]);
    const columns = Object.fromEntries(
      grouped.columns.map(({ column, tickets }) => [
        column,
        tickets.map((group) => [group.ticket.key, group.threads.map((t) => t.id)]),
      ]),
    );
    expect(columns.backlog).toEqual([["1", ["done"]]]);
    expect(columns.inProgress).toEqual([["2", ["busy"]]]);
  });

  it("lists the ones still going first and holds back the older finished ones", () => {
    const finished = Array.from({ length: 10 }, (_, index) => shell(`f${index}`, "o"));
    const asking = shell("asking", "o", { hasPendingApprovals: true });
    const folded = orchestratorChildRows([...finished, asking], false);
    expect(folded.rows[0]).toEqual({ thread: asking, state: "needsYou" });
    expect([folded.rows.length, folded.live, folded.hidden]).toEqual([9, 1, 2]);
    expect(orchestratorChildRows([...finished, asking], true).hidden).toBe(0);
  });
});

describe("groupProjectTickets", () => {
  it("files each conversation under the orchestrator, its tickets, or the rest", () => {
    const backlog = ticket("1", LOCAL_STATES[0]!, { tracker: "local" });
    const started = ticket("2", LOCAL_STATES[2]!, { tracker: "local" });
    const unlisted = ticket("9", LOCAL_STATES[3]!, { tracker: "local" });
    const grouped = groupProjectTickets({
      entries: [backlog, started],
      threads: [
        thread("orchestrator", [], [ORCHESTRATOR_THREAD_TAG]),
        thread("work", [link(started)]),
        thread("both", [link(started), link(backlog)]),
        thread("stale", [link(unlisted)]),
        thread("loose"),
        thread("second-orchestrator", [], [ORCHESTRATOR_THREAD_TAG]),
      ],
    });
    expect(grouped.orchestrator?.id).toBe("orchestrator");
    expect(grouped.other.map((t) => t.id)).toEqual(["loose", "second-orchestrator"]);
    const byColumn = Object.fromEntries(
      grouped.columns.map(({ column, tickets }) => [
        column,
        tickets.map((group) => [group.ticket.key, group.threads.map((t) => t.id)]),
      ]),
    );
    expect(byColumn).toEqual({
      inProgress: [
        ["2", ["work", "both"]],
        // Known only from its link, so it has no state and its conversation started it.
        ["9", ["stale"]],
      ],
      review: [],
      ready: [],
      backlog: [["1", ["both"]]],
      done: [],
    });
  });

  it("keeps two projects' local tickets with the same number apart", () => {
    const mine = ticket("1", LOCAL_STATES[0]!, { tracker: "local", projectId: "p1" });
    const theirs = ticket("1", LOCAL_STATES[0]!, { tracker: "local", projectId: "p2" });
    const grouped = groupProjectTickets({
      entries: [mine, theirs],
      threads: [thread("t", [link(theirs)])],
    });
    const backlog = grouped.columns.find((c) => c.column === "backlog")!.tickets;
    expect(backlog.map((group) => [group.ticket.projectId, group.threads.length])).toEqual([
      ["p1", 0],
      ["p2", 1],
    ]);
  });
});

describe("groupProjectTickets with drafts", () => {
  it("files a ticket's unsent draft under it without starting the ticket", () => {
    const waiting = ticket("1", open);
    const unlisted = ticket("7", open);
    const grouped = groupProjectTickets({
      entries: [waiting],
      threads: [],
      drafts: [
        { draftId: "d1", issue: link(waiting) },
        { draftId: "d2", issue: link(unlisted) },
      ],
    });
    const groups = grouped.columns.flatMap(({ column, tickets }) =>
      tickets.map((group) => [column, group.ticket.key, group.drafts.map((d) => d.draftId)]),
    );
    // A plain open issue with only a draft is still backlog: nothing has been sent on it.
    expect(groups).toEqual([
      ["backlog", "1", ["d1"]],
      ["backlog", "7", ["d2"]],
    ]);
    expect(grouped.other).toEqual([]);
  });
});

describe("applyThreadMark", () => {
  const issue: NonNullable<PendingThreadMark["issue"]> = (() => {
    const {
      source: _source,
      linkedAt: _linkedAt,
      ...rest
    } = link(ticket("1", LOCAL_STATES[0]!, { tracker: "local" }));
    return rest;
  })();
  const effects = (overrides: Partial<ThreadMarkEffects> = {}) => {
    const calls: string[] = [];
    const all: ThreadMarkEffects = {
      setTag: async (tag) => (calls.push(`tag:${tag}`), true),
      linkIssue: async () => (calls.push("link"), true),
      readTicket: async () => (
        calls.push("read"),
        { state: LOCAL_STATES[0]!, states: LOCAL_STATES }
      ),
      moveTicket: async (_issue, state) => (calls.push(`move:${state}`), true),
      ...overrides,
    };
    return { calls, all };
  };

  it("links the sent conversation, then moves its waiting ticket to In progress", async () => {
    const { calls, all } = effects();
    await expect(applyThreadMark({ issue }, all)).resolves.toEqual({
      applied: true,
      startedAs: "In progress",
      moved: true,
    });
    expect(calls).toEqual(["link", "read", "move:In progress"]);
  });

  it("moves nothing when the link did not take, so the mark is tried again", async () => {
    const { calls, all } = effects({ linkIssue: async () => false });
    await expect(applyThreadMark({ issue }, all)).resolves.toEqual({ applied: false });
    expect(calls).toEqual([]);
  });

  it("leaves a ticket already under way where it is", async () => {
    const { calls, all } = effects({
      readTicket: async () => ({ state: LOCAL_STATES[3]!, states: LOCAL_STATES }),
    });
    await expect(applyThreadMark({ issue }, all)).resolves.toEqual({
      applied: true,
      startedAs: null,
      moved: false,
    });
    expect(calls).toEqual(["link"]);
  });

  it("tags an orchestrator without reading any ticket", async () => {
    const { calls, all } = effects();
    await applyThreadMark({ tag: ORCHESTRATOR_THREAD_TAG as PendingThreadMark["tag"] }, all);
    expect(calls).toEqual([`tag:${ORCHESTRATOR_THREAD_TAG}`]);
  });

  it("reports a move the tracker refused", async () => {
    const { all } = effects({ moveTicket: async () => false });
    await expect(applyThreadMark({ issue }, all)).resolves.toEqual({
      applied: true,
      startedAs: "In progress",
      moved: false,
    });
  });
});

describe("localTicketPath", () => {
  it("reads the file behind a local ticket's link", () => {
    expect(
      localTicketPath({ tracker: "local", url: "file:///Users/me/My App/.tare/tickets/3.md" }),
    ).toBe("/Users/me/My App/.tare/tickets/3.md");
  });

  it("leaves every other link alone", () => {
    expect(
      localTicketPath({ tracker: "github", url: "https://github.com/acme/app/issues/3" }),
    ).toBeNull();
    expect(localTicketPath({ tracker: "local", url: "https://example.com/3" })).toBeNull();
  });
});

describe("ticketNextState", () => {
  it("moves a ticket one column along the board", () => {
    expect(LOCAL_STATES.slice(0, 4).map((state) => ticketNextState(state, LOCAL_STATES))).toEqual([
      "Ready",
      "In progress",
      "Review",
      "Done",
    ]);
    expect(ticketNextState(LOCAL_STATES[4]!, LOCAL_STATES)).toBeNull();
  });

  it("skips columns a tracker has no state for", () => {
    expect(ticketNextState(open, [open, { category: "closed", name: "Closed" }])).toBe("Closed");
  });
});

describe("summarizeProjectTickets", () => {
  const status = (id: string, issues: ThreadIssueLink[], waiting: boolean) => ({
    ...thread(id, issues),
    source: { tags: [], pendingRuntimeRequest: null },
    hasPendingApprovals: waiting,
    hasPendingUserInput: false,
    runtime: null,
  });

  it("counts open tickets by column and each conversation waiting on the user once", () => {
    const started = ticket("1", LOCAL_STATES[2]!, { tracker: "local" });
    const ready = ticket("2", LOCAL_STATES[1]!, { tracker: "local" });
    const done = ticket("3", LOCAL_STATES[4]!, { tracker: "local" });
    const summary = summarizeProjectTickets(
      groupProjectTickets({
        entries: [started, ready, done],
        threads: [
          status("both", [link(started), link(ready)], true),
          status("quiet", [link(started)], false),
          status("loose", [], true),
        ],
      }),
    );
    expect(summary).toEqual({ needsYou: 2, inProgress: 1, review: 0, ready: 1, open: 2 });
  });
});

describe("isTicketStalled", () => {
  const NOW = Date.parse("2026-12-10T12:00:00.000Z");
  const HOUR = 60 * 60 * 1000;
  const at = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
  const conversation = (
    overrides: Partial<Parameters<typeof isTicketStalled>[0]["threads"][number]> = {},
  ): Parameters<typeof isTicketStalled>[0]["threads"][number] => ({
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    runtime: null,
    settledOverride: null,
    updatedAt: at(NOW - 30 * HOUR),
    ...overrides,
  });
  const running = {
    status: "running",
    activeRunId: null,
    providerInstanceId: "claude",
    providerName: null,
    lastError: null,
    updatedAt: at(NOW),
  } as NonNullable<ReturnType<typeof conversation>["runtime"]>;
  const stalled = (...threads: ReturnType<typeof conversation>[]) =>
    isTicketStalled({ column: "inProgress", threads }, NOW);

  it("marks a ticket in progress whose conversations are settled or long quiet", () => {
    expect(stalled(conversation())).toBe(true);
    expect(
      stalled(conversation({ settledOverride: "settled", updatedAt: at(NOW) }), conversation()),
    ).toBe(true);
    expect(stalled(conversation({ runtime: { ...running, status: "failed" } }))).toBe(true);
  });

  it("leaves a ticket alone while anything on it runs, waits on the developer or was just active", () => {
    expect(stalled(conversation(), conversation({ runtime: running }))).toBe(false);
    expect(stalled(conversation({ hasPendingApprovals: true }))).toBe(false);
    expect(stalled(conversation({ hasPendingUserInput: true }))).toBe(false);
    expect(stalled(conversation({ updatedAt: at(NOW - 2 * HOUR) }))).toBe(false);
    // At work when its machine dropped off: what it is doing now is unknown.
    expect(stalled(conversation({ runtime: running, connectionPhase: "offline" }))).toBe(false);
  });

  it("says nothing of a ticket with no conversation or in another column", () => {
    expect(stalled()).toBe(false);
    expect(isTicketStalled({ column: "review", threads: [conversation()] }, NOW)).toBe(false);
    expect(isTicketStalled({ column: "backlog", threads: [conversation()] }, NOW)).toBe(false);
  });
});

describe("draft thread marks", () => {
  const environmentId = EnvironmentId.make("env");
  const projectId = ProjectId.make("p1");
  const mark = (draftId: string, createdAt = "2026-12-20T00:00:00.000Z"): DraftThreadMark => ({
    environmentId,
    projectId,
    draftId,
    createdAt,
    tag: ORCHESTRATOR_THREAD_TAG,
  });
  const now = Date.parse("2026-12-21T00:00:00.000Z");

  it("keeps one mark per draft and drops expired ones", () => {
    const marks = withDraftThreadMark(
      [mark("a"), mark("old", "2026-11-01T00:00:00.000Z")],
      mark("a", "2026-12-21T00:00:00.000Z"),
      now,
    );
    expect(marks.map((entry) => [entry.draftId, entry.createdAt])).toEqual([
      ["a", "2026-12-21T00:00:00.000Z"],
    ]);
  });

  it("binds a sent draft's mark to its thread, unless the draft moved project", () => {
    const threadId = ThreadId.make("t1");
    expect(
      bindDraftThreadMark([mark("a"), mark("b")], "a", { environmentId, projectId, threadId }),
    ).toEqual([{ ...mark("a"), threadId }, mark("b")]);
    expect(
      bindDraftThreadMark([mark("a")], "a", {
        environmentId,
        projectId: ProjectId.make("p2"),
        threadId,
      }),
    ).toEqual([]);
  });
});

describe("createTicketListingReloadGate", () => {
  it("reads the listing again once for each set of unlisted projects", () => {
    const shouldReload = createTicketListingReloadGate();
    expect(shouldReload("")).toBe(false);
    expect(shouldReload("env-1:project-1")).toBe(true);
    // A project with no tracker stays unlisted after the re-read; it must not loop.
    expect(shouldReload("env-1:project-1")).toBe(false);
    expect(shouldReload("env-1:project-1,env-1:project-2")).toBe(true);
  });
});
