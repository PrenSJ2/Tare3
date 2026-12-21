/**
 * Tare3's tickets-first view of a project: its orchestrator conversation, its tickets in board
 * columns with the conversations linked to each, and whatever conversations are left over.
 * Shared by every client that draws a project as a ticket board.
 */
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  ThreadIssueKey,
  ThreadTag,
  TrimmedNonEmptyString,
  threadIssueKeyOf,
  type IssueListEntry,
  type IssueListResult,
  type IssueScopeRef,
  type IssueState,
  type ScopedProjectRef,
  type ThreadIssueLink,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import {
  resolveThreadListStatus,
  resolveThreadRequest,
  type ThreadListStatusInput,
} from "./threadStatus.ts";

/** The tag that marks a project's orchestrator: its general conversation, tied to no ticket. */
export const ORCHESTRATOR_THREAD_TAG = "orchestrator";

export type TicketColumn = "backlog" | "ready" | "inProgress" | "review" | "done";

/** Left to right, as a board lays them out. */
export const TICKET_BOARD_COLUMNS: ReadonlyArray<TicketColumn> = [
  "backlog",
  "ready",
  "inProgress",
  "review",
  "done",
];

/** Top to bottom in a sidebar: what is moving first, what is finished last. */
const TICKET_SIDEBAR_COLUMNS: ReadonlyArray<TicketColumn> = [
  "inProgress",
  "review",
  "ready",
  "backlog",
  "done",
];

export const TICKET_COLUMN_LABELS = {
  backlog: msg({ context: "ticket board column" })`Backlog`,
  ready: msg({ context: "ticket board column" })`Ready`,
  inProgress: msg({ context: "ticket board column" })`In progress`,
  review: msg({ context: "ticket board column" })`Review`,
  done: msg({ context: "ticket board column" })`Done`,
} as const;

const NAMED_COLUMNS: ReadonlyMap<string, TicketColumn> = new Map([
  ["backlog", "backlog"],
  ["triage", "backlog"],
  ["icebox", "backlog"],
  ["ready", "ready"],
  ["todo", "ready"],
  ["inprogress", "inProgress"],
  ["doing", "inProgress"],
  ["started", "inProgress"],
  ["review", "review"],
  ["inreview", "review"],
  ["codereview", "review"],
]);

/**
 * Where a ticket sits on the board. Trackers name their states differently, so a state is read by
 * name where the name is one a board knows, and otherwise by category: a plain open issue someone
 * is already talking to an agent about is in progress, one nobody has started is backlog.
 */
export function ticketColumn(state: IssueState | null, hasConversations: boolean): TicketColumn {
  if (state?.category === "closed") return "done";
  const named = state ? NAMED_COLUMNS.get(state.name.toLowerCase().replace(/[^a-z]/g, "")) : null;
  if (named) return named;
  return hasConversations ? "inProgress" : "backlog";
}

/** Each column's own name, compacted the way a state name is read. */
const COLUMN_NAMES: Readonly<Record<TicketColumn, string>> = {
  backlog: "backlog",
  ready: "ready",
  inProgress: "inprogress",
  review: "review",
  done: "done",
};

/** A ticket's tracker state where it says more than its column does; null where it repeats it. */
export function ticketStateBesideColumn(
  state: IssueState | null | undefined,
  column: TicketColumn,
): string | null {
  if (!state) return null;
  return state.name.toLowerCase().replace(/[^a-z]/g, "") === COLUMN_NAMES[column]
    ? null
    : state.name;
}

/**
 * The state a ticket moves to when a conversation starts on it: the tracker's in-progress state,
 * for a ticket still waiting in Backlog or Ready. Null leaves it where it is.
 */
export function ticketStartState(
  current: IssueState,
  states: ReadonlyArray<IssueState>,
): string | null {
  const column = ticketColumn(current, false);
  if (column !== "backlog" && column !== "ready") return null;
  return (
    states.find((state) => state.category === "open" && ticketColumn(state, false) === "inProgress")
      ?.name ?? null
  );
}

/** What a ticket row and a thread link both know about a ticket. */
export type TicketRef = Pick<
  ThreadIssueLink,
  "tracker" | "host" | "scope" | "key" | "projectId" | "url" | "displayKey" | "title"
>;

/**
 * A ticket's identity. Local tickets are numbered per project, so two projects' T-1 are different
 * tickets even though their tracker, host and scope match.
 */
function ticketIdentity(ticket: Omit<TicketRef, "url" | "displayKey" | "title">): string {
  const key = threadIssueKeyOf(ticket);
  return ticket.tracker === "local" ? `${key}\u0000${ticket.projectId}` : key;
}

export interface TicketGroup<T> {
  readonly identity: string;
  readonly ticket: TicketRef;
  /** The listing's row, or null for a ticket known only from a conversation's link. */
  readonly entry: IssueListEntry | null;
  readonly column: TicketColumn;
  readonly threads: ReadonlyArray<T>;
}

export interface ProjectTickets<T> {
  readonly orchestrator: T | null;
  readonly columns: ReadonlyArray<{
    readonly column: TicketColumn;
    readonly tickets: ReadonlyArray<TicketGroup<T>>;
  }>;
  readonly other: ReadonlyArray<T>;
}

// A client shell keeps the server's tags on its `source`, not beside its own fields.
type TicketThread = {
  readonly source: { readonly tags?: ReadonlyArray<string> | undefined };
  readonly issues?: ReadonlyArray<ThreadIssueLink> | undefined;
};

export function isOrchestratorThread(thread: TicketThread): boolean {
  return thread.source.tags?.includes(ORCHESTRATOR_THREAD_TAG) === true;
}

/**
 * One project's tickets and conversations. `entries` are the project's listed tickets, newest
 * first; `threads` its live conversations in the order they should show. The first orchestrator
 * thread is the project's orchestrator. A conversation linked to a ticket the listing did not
 * return still finds it, named as the link remembers it.
 */
export function groupProjectTickets<T extends TicketThread>(input: {
  readonly entries: ReadonlyArray<IssueListEntry>;
  readonly threads: ReadonlyArray<T>;
  readonly columns?: ReadonlyArray<TicketColumn>;
}): ProjectTickets<T> {
  const tickets = new Map<string, { ticket: TicketRef; entry: IssueListEntry | null }>();
  for (const entry of input.entries) {
    const identity = ticketIdentity(entry);
    if (!tickets.has(identity)) tickets.set(identity, { ticket: entry, entry });
  }
  const threadsByTicket = new Map<string, T[]>();
  const other: T[] = [];
  let orchestrator: T | null = null;
  for (const thread of input.threads) {
    if (isOrchestratorThread(thread)) {
      if (orchestrator === null) {
        orchestrator = thread;
        continue;
      }
    }
    const links = thread.issues ?? [];
    if (links.length === 0) {
      other.push(thread);
      continue;
    }
    const seen = new Set<string>();
    for (const link of links) {
      const identity = ticketIdentity(link);
      if (seen.has(identity)) continue;
      seen.add(identity);
      if (!tickets.has(identity)) tickets.set(identity, { ticket: link, entry: null });
      const list = threadsByTicket.get(identity);
      if (list) list.push(thread);
      else threadsByTicket.set(identity, [thread]);
    }
  }
  const byColumn = new Map<TicketColumn, TicketGroup<T>[]>();
  for (const [identity, { ticket, entry }] of tickets) {
    const threads = threadsByTicket.get(identity) ?? [];
    const column = ticketColumn(entry?.state ?? null, threads.length > 0);
    const group = { identity, ticket, entry, column, threads };
    const list = byColumn.get(column);
    if (list) list.push(group);
    else byColumn.set(column, [group]);
  }
  return {
    orchestrator,
    columns: (input.columns ?? TICKET_SIDEBAR_COLUMNS).map((column) => ({
      column,
      tickets: byColumn.get(column) ?? [],
    })),
    other,
  };
}

/**
 * The opening message of a conversation started on a ticket. Agent-facing, so English: the
 * ticket's key and title, its brief, and where to read the rest.
 */
export function ticketConversationPrompt(ticket: {
  readonly displayKey: string;
  readonly title: string;
  readonly url: string;
  readonly body?: string | null | undefined;
}): string {
  const brief = ticket.body?.trim() ?? "";
  return [`${ticket.displayKey} ${ticket.title}`, brief, ticket.url]
    .filter((part) => part.length > 0)
    .join("\n\n");
}

/**
 * What a draft becomes once its thread exists: a draft has no server thread to tag or link, so
 * the marks wait until the first send creates one. Kept per device, beside the drafts.
 */
export const PendingThreadMark = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  projectId: ProjectId,
  draftId: Schema.String,
  createdAt: Schema.String,
  tag: Schema.optional(ThreadTag),
  issue: Schema.optional(
    Schema.Struct({
      ...ThreadIssueKey.fields,
      projectId: ProjectId,
      url: TrimmedNonEmptyString,
      displayKey: TrimmedNonEmptyString,
      title: TrimmedNonEmptyString,
    }),
  ),
});
export type PendingThreadMark = typeof PendingThreadMark.Type;

const PENDING_MARK_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** Sets a draft's marks, replacing any it had: the last thing asked of a draft is what it is. */
export function withPendingThreadMark(
  marks: ReadonlyArray<PendingThreadMark>,
  mark: PendingThreadMark,
  now: number,
): ReadonlyArray<PendingThreadMark> {
  return [
    ...marks.filter(
      (existing) =>
        !(existing.environmentId === mark.environmentId && existing.threadId === mark.threadId) &&
        now - Date.parse(existing.createdAt) < PENDING_MARK_TTL_MS,
    ),
    mark,
  ];
}

const projectKey = (environmentId: EnvironmentId, projectId: ProjectId) =>
  `${environmentId}\u0000${projectId}`;

export interface TicketListingIndex {
  /** The tickets of these projects, a folder's members, newest first. */
  readonly entriesFor: (refs: ReadonlyArray<ScopedProjectRef>) => ReadonlyArray<IssueListEntry>;
  /** Where a new ticket for one of these projects is filed, and the environment that files it. */
  readonly scopeFor: (
    refs: ReadonlyArray<ScopedProjectRef>,
  ) => { readonly environmentId: EnvironmentId; readonly scope: IssueScopeRef } | null;
}

/** Files every environment's listings under the projects they belong to. */
export function indexTicketListing(
  answers: ReadonlyArray<readonly [EnvironmentId, IssueListResult]>,
): TicketListingIndex {
  const entries = new Map<string, IssueListEntry[]>();
  const scopes = new Map<string, IssueScopeRef>();
  const seen = new Set<string>();
  for (const [environmentId, result] of answers) {
    for (const entry of result.entries) {
      const key = projectKey(environmentId, entry.projectId);
      const identity = `${key}\u0000${ticketIdentity(entry)}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      const bucket = entries.get(key);
      if (bucket) bucket.push(entry);
      else entries.set(key, [entry]);
    }
    for (const scope of result.scopes ?? []) {
      const key = projectKey(environmentId, scope.projectId);
      if (!scopes.has(key)) scopes.set(key, scope);
    }
    for (const entry of result.entries) {
      const key = projectKey(environmentId, entry.projectId);
      if (!scopes.has(key)) {
        const { projectId, tracker, host, scope } = entry;
        scopes.set(key, { projectId, tracker, host, scope });
      }
    }
  }
  return {
    entriesFor: (refs) => {
      const found = refs.flatMap(
        (ref) => entries.get(projectKey(ref.environmentId, ref.projectId)) ?? [],
      );
      return refs.length < 2
        ? found
        : [...found].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    },
    scopeFor: (refs) => {
      for (const ref of refs) {
        const scope = scopes.get(projectKey(ref.environmentId, ref.projectId));
        if (scope) return { environmentId: ref.environmentId, scope };
      }
      return null;
    },
  };
}

/**
 * The state a ticket moves to next along the board: Backlog to Ready, Ready to In progress, In
 * progress to Review, Review to a completed state, skipping columns the tracker has no state for.
 * Null once the ticket is done.
 */
export function ticketNextState(
  current: IssueState,
  states: ReadonlyArray<IssueState>,
): string | null {
  const column = ticketColumn(current, false);
  for (const next of TICKET_BOARD_COLUMNS.slice(TICKET_BOARD_COLUMNS.indexOf(column) + 1)) {
    const target =
      next === "done"
        ? states.find(
            (state) =>
              state.category === "closed" &&
              (state.closeReason === undefined || state.closeReason === "completed"),
          )
        : states.find((state) => state.category === "open" && ticketColumn(state, false) === next);
    if (target !== undefined) return target.name === current.name ? null : target.name;
  }
  return null;
}

const TICKET_SOURCE_NAMES: ReadonlyMap<string, string> = new Map([
  ["github", "GitHub"],
  ["gitlab", "GitLab"],
  ["gitcafe", "git.cafe"],
  ["forgejo", "Forgejo"],
  ["azure-devops", "Azure DevOps"],
  ["linear", "Linear"],
  ["jira", "Jira"],
]);

/** The product a project's tickets come from, by name; null for tickets kept in the project itself. */
export function ticketSourceName(tracker: string): string | null {
  if (tracker === "local") return null;
  return TICKET_SOURCE_NAMES.get(tracker) ?? tracker;
}

type ActivityThread = TicketThread & ThreadListStatusInput;

/** What a ticket's conversations are doing: how many wait on the user, and how many are at work. */
export function ticketActivity(threads: ReadonlyArray<ActivityThread>) {
  let needsYou = 0;
  let working = 0;
  for (const thread of threads) {
    if (resolveThreadRequest(thread) !== null) needsYou += 1;
    else if (resolveThreadListStatus(thread) === "working") working += 1;
  }
  return { needsYou, working, conversations: threads.length };
}

export interface ProjectTicketSummary {
  /** Conversations, the orchestrator's included, waiting on the user. */
  readonly needsYou: number;
  readonly inProgress: number;
  readonly review: number;
  readonly ready: number;
  /** Tickets not yet done. */
  readonly open: number;
}

/** A project's one-line status, as counts. */
export function summarizeProjectTickets<T extends ActivityThread>(
  grouped: ProjectTickets<T>,
): ProjectTicketSummary {
  const threads = new Set<T>(grouped.other);
  if (grouped.orchestrator !== null) threads.add(grouped.orchestrator);
  const count = (column: TicketColumn) =>
    grouped.columns.find((entry) => entry.column === column)?.tickets.length ?? 0;
  let open = 0;
  for (const { column, tickets } of grouped.columns) {
    if (column !== "done") open += tickets.length;
    for (const ticket of tickets) for (const thread of ticket.threads) threads.add(thread);
  }
  return {
    needsYou: ticketActivity([...threads]).needsYou,
    inProgress: count("inProgress"),
    review: count("review"),
    ready: count("ready"),
    open,
  };
}

/**
 * A mark made before its thread has an id. Clients that name a thread only when its draft is
 * first sent keep the mark by draft, and bind it to the thread then.
 */
export const DraftThreadMark = Schema.Struct({
  ...PendingThreadMark.fields,
  threadId: Schema.optional(ThreadId),
});
export type DraftThreadMark = typeof DraftThreadMark.Type;

const expired = (mark: { readonly createdAt: string }, now: number) =>
  !(now - Date.parse(mark.createdAt) < PENDING_MARK_TTL_MS);

/** Sets a draft's marks, replacing any it had, and drops marks too old to still be waited on. */
export function withDraftThreadMark(
  marks: ReadonlyArray<DraftThreadMark>,
  mark: DraftThreadMark,
  now: number,
): ReadonlyArray<DraftThreadMark> {
  return [
    ...marks.filter(
      (existing) =>
        !(existing.environmentId === mark.environmentId && existing.draftId === mark.draftId) &&
        !expired(existing, now),
    ),
    mark,
  ];
}

/**
 * Binds a draft's mark to the thread its first send created. A draft moved to another project
 * before sending no longer belongs to the ticket or orchestrator it was marked for, so its mark
 * is dropped.
 */
export function bindDraftThreadMark(
  marks: ReadonlyArray<DraftThreadMark>,
  draftId: string,
  thread: {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
  },
): ReadonlyArray<DraftThreadMark> {
  return marks.flatMap((mark) => {
    if (mark.draftId !== draftId || mark.threadId !== undefined) return [mark];
    return mark.environmentId === thread.environmentId && mark.projectId === thread.projectId
      ? [{ ...mark, threadId: thread.threadId }]
      : [];
  });
}
