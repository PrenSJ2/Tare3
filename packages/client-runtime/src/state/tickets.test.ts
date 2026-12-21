import {
  IssueTrackerKind,
  ProjectId,
  type IssueListEntry,
  type IssueState,
  type ThreadIssueLink,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  groupProjectTickets,
  ORCHESTRATOR_THREAD_TAG,
  ticketColumn,
  ticketStartState,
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
  tags,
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
