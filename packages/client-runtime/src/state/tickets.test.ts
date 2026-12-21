import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  ThreadId,
  type IssueListEntry,
  type IssueState,
  type ThreadIssueLink,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyThreadMark,
  bindDraftThreadMark,
  groupProjectTickets,
  localTicketPath,
  ORCHESTRATOR_THREAD_TAG,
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
