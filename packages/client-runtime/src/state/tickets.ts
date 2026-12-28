/**
 * Tare3's tickets-first view of a project: its orchestrator conversation, its tickets in board
 * columns with the conversations linked to each, and whatever conversations are left over.
 * Shared by every client that draws a project as a ticket board.
 */
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts/baseSchemas";
import { type ScopedProjectRef } from "@t3tools/contracts/environment";
import {
  ThreadIssueKey,
  threadIssueKeyOf,
  type IssueListEntry,
  type IssueListInput,
  type IssueListResult,
  type IssueRef,
  type IssueScopeRef,
  type IssueState,
  type ThreadIssueLink,
} from "@t3tools/contracts/issue";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import {
  isTareOrchestratorThread,
  isTareTicketStalled,
  TARE_ORCHESTRATOR_THREAD_TAG,
} from "@t3tools/contracts/tareLibrary";
import { ThreadTag } from "@t3tools/contracts/threadTags";
import * as Schema from "effect/Schema";
import { msg, part, plural, type Msg } from "gt-i18n";

import {
  resolveThreadListStatus,
  resolveThreadRequest,
  type ThreadListStatusInput,
} from "./threadStatus.ts";

export const ORCHESTRATOR_THREAD_TAG = TARE_ORCHESTRATOR_THREAD_TAG;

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

export interface TicketGroup<T, D = never> {
  readonly identity: string;
  readonly ticket: TicketRef;
  /** The listing's row, or null for a ticket known only from a conversation's link. */
  readonly entry: IssueListEntry | null;
  readonly column: TicketColumn;
  readonly threads: ReadonlyArray<T>;
  /** Unsent drafts started on the ticket. They show under it but do not start it. */
  readonly drafts: ReadonlyArray<D>;
}

export interface ProjectTickets<T, D = never> {
  readonly orchestrator: T | null;
  /** Conversations the orchestrator started that are tied to no ticket: reviews, research. */
  readonly delegated: ReadonlyArray<T>;
  readonly columns: ReadonlyArray<{
    readonly column: TicketColumn;
    readonly tickets: ReadonlyArray<TicketGroup<T, D>>;
  }>;
  readonly other: ReadonlyArray<T>;
}

/** An unsent draft marked for a ticket: linked to it on the device until its first send. */
type TicketDraft = { readonly issue: TicketRef };

// A client shell keeps the server's tags on its `source`, not beside its own fields.
type TicketThread = {
  readonly source: { readonly tags?: ReadonlyArray<string> | undefined };
  readonly issues?: ReadonlyArray<ThreadIssueLink> | undefined;
  readonly lineage?: { readonly parentThreadId: string | null } | undefined;
};

/**
 * The project's own orchestrator. A conversation it starts is built from it and so carries its
 * tag too, which is why the tag alone does not say: the orchestrator is the one with no parent.
 */
export function isOrchestratorThread(thread: TicketThread): boolean {
  return isTareOrchestratorThread({ tags: thread.source.tags, lineage: thread.lineage });
}

/** What a client calls the orchestrator wherever it names it, whatever its first message was. */
export const ORCHESTRATOR_LABEL = msg({
  context: "the project's general conversation",
})`Orchestrator`;

type ChildThread = {
  readonly environmentId: string;
  readonly id: string;
  readonly archivedAt: string | null;
  readonly updatedAt: string;
  readonly lineage: { readonly parentThreadId: string | null };
};

/** The conversations the orchestrator started and nobody has archived, newest first. */
export function orchestratorChildren<T extends ChildThread>(
  orchestrator: Pick<ChildThread, "environmentId" | "id"> | null,
  threads: ReadonlyArray<T>,
): ReadonlyArray<T> {
  if (orchestrator === null) return [];
  return threads
    .filter(
      (thread) =>
        thread.lineage.parentThreadId === orchestrator.id &&
        thread.environmentId === orchestrator.environmentId &&
        thread.archivedAt === null,
    )
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

const OWN_NUMBER = /^#(\d+)[\s:.-]+(?=\S)/;

/**
 * The title to show for a conversation the orchestrator started. An orchestrator numbers its
 * hand-offs for itself, and that number sits where a ticket's would. It is dropped unless it is
 * the key of a ticket the conversation is linked to.
 */
export function orchestratorChildTitle(thread: {
  readonly title: string;
  readonly issues?: ReadonlyArray<Pick<ThreadIssueLink, "key" | "displayKey">> | undefined;
}): string {
  const own = OWN_NUMBER.exec(thread.title);
  if (own === null) return thread.title;
  const number = own[1];
  const isTicket = (thread.issues ?? []).some(
    (issue) => issue.key === number || issue.displayKey === `#${number}`,
  );
  return isTicket ? thread.title : thread.title.slice(own[0].length);
}

/**
 * What a conversation's title reads as: the orchestrator by its role, as the sidebar names it,
 * and what it started without its private number. Renaming still edits the stored title.
 */
export function threadDisplayTitle(
  thread: TicketThread & { readonly title: string },
  parent: TicketThread | null | undefined,
): string | typeof ORCHESTRATOR_LABEL {
  if (isOrchestratorThread(thread)) return ORCHESTRATOR_LABEL;
  return parent != null && isOrchestratorThread(parent)
    ? orchestratorChildTitle(thread)
    : thread.title;
}

export type OrchestratorChildState = "needsYou" | "working" | "stopped" | "reported";

export const ORCHESTRATOR_CHILD_STATE_LABELS = {
  needsYou: msg({ context: "state of a conversation the orchestrator started" })`Needs you`,
  working: msg({ context: "state of a conversation the orchestrator started" })`Working`,
  stopped: msg({ context: "state of a conversation the orchestrator started" })`Stopped`,
  reported: msg({ context: "state of a conversation the orchestrator started" })`Reported back`,
} as const;

/** Where a conversation the orchestrator started stands, from what a thread row already knows. */
export function orchestratorChildState(thread: ThreadListStatusInput): OrchestratorChildState {
  if (resolveThreadRequest(thread) !== null) return "needsYou";
  const status = resolveThreadListStatus(thread);
  if (status === "working" || status === "preparing") return "working";
  if (status === "waiting" && thread.runtime?.status === "running") return "working";
  if (status === "failed" || status === "limited") return "stopped";
  return "reported";
}

/** How many finished conversations a folded-open list shows before it asks to show the rest. */
const ORCHESTRATOR_CHILDREN_SHOWN = 8;

/**
 * The orchestrator's ticketless conversations as a list draws them: the ones still going first,
 * then the newest that reported back, with the count of those left out.
 */
export function orchestratorChildRows<T extends ThreadListStatusInput>(
  threads: ReadonlyArray<T>,
  showAll: boolean,
): {
  readonly rows: ReadonlyArray<{ readonly thread: T; readonly state: OrchestratorChildState }>;
  readonly live: number;
  readonly hidden: number;
} {
  const rows = threads.map((thread) => ({ thread, state: orchestratorChildState(thread) }));
  const live = rows.filter((row) => row.state !== "reported");
  const reported = rows.filter((row) => row.state === "reported");
  const shown = showAll ? reported : reported.slice(0, ORCHESTRATOR_CHILDREN_SHOWN);
  return {
    rows: [...live, ...shown],
    live: live.length,
    hidden: reported.length - shown.length,
  };
}

/**
 * One project's tickets, newest first, with its conversations and unsent ticket drafts filed
 * under them; the first orchestrator thread is the orchestrator. A link to an unlisted ticket
 * still finds it. A draft never moves its ticket, and a `delegated` conversation only while live.
 */
export function groupProjectTickets<T extends TicketThread, D extends TicketDraft = never>(input: {
  readonly entries: ReadonlyArray<IssueListEntry>;
  readonly threads: ReadonlyArray<T>;
  readonly drafts?: ReadonlyArray<D>;
  readonly columns?: ReadonlyArray<TicketColumn>;
  readonly delegated?: {
    readonly threads: ReadonlyArray<T>;
    readonly live: (thread: T) => boolean;
  };
}): ProjectTickets<T, D> {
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
  const delegated: T[] = [];
  const started = new Set<string>(threadsByTicket.keys());
  for (const thread of input.delegated?.threads ?? []) {
    const links = thread.issues ?? [];
    if (links.length === 0) {
      delegated.push(thread);
      continue;
    }
    const seen = new Set<string>();
    for (const link of links) {
      const identity = ticketIdentity(link);
      if (seen.has(identity)) continue;
      seen.add(identity);
      if (!tickets.has(identity)) tickets.set(identity, { ticket: link, entry: null });
      if (input.delegated?.live(thread)) started.add(identity);
      const list = threadsByTicket.get(identity);
      if (list) list.push(thread);
      else threadsByTicket.set(identity, [thread]);
    }
  }
  const draftsByTicket = new Map<string, D[]>();
  for (const draft of input.drafts ?? []) {
    const identity = ticketIdentity(draft.issue);
    if (!tickets.has(identity)) tickets.set(identity, { ticket: draft.issue, entry: null });
    const list = draftsByTicket.get(identity);
    if (list) list.push(draft);
    else draftsByTicket.set(identity, [draft]);
  }
  const byColumn = new Map<TicketColumn, TicketGroup<T, D>[]>();
  for (const [identity, { ticket, entry }] of tickets) {
    const threads = threadsByTicket.get(identity) ?? [];
    const column = ticketColumn(entry?.state ?? null, started.has(identity));
    const drafts = draftsByTicket.get(identity) ?? [];
    const group = { identity, ticket, entry, column, threads, drafts };
    const list = byColumn.get(column);
    if (list) list.push(group);
    else byColumn.set(column, [group]);
  }
  return {
    orchestrator,
    delegated,
    columns: (input.columns ?? TICKET_SIDEBAR_COLUMNS).map((column) => ({
      column,
      tickets: byColumn.get(column) ?? [],
    })),
    other,
  };
}

type BoardThread = TicketThread &
  ChildThread &
  ThreadListStatusInput & { readonly lineage: Parameters<typeof isListedThreadLineage>[0] };

/**
 * A project's board from every conversation it has that is not archived: the listed ones as
 * themselves, and what its orchestrator started filed in with them.
 */
export function groupProjectBoard<T extends BoardThread, D extends TicketDraft = never>(input: {
  readonly entries: ReadonlyArray<IssueListEntry>;
  readonly threads: ReadonlyArray<T>;
  readonly drafts?: ReadonlyArray<D>;
  readonly columns?: ReadonlyArray<TicketColumn>;
}): ProjectTickets<T, D> {
  const listed = input.threads.filter((thread) => isListedThreadLineage(thread.lineage));
  return groupProjectTickets({
    ...input,
    threads: listed,
    delegated: {
      threads: orchestratorChildren(listed.find(isOrchestratorThread) ?? null, input.threads),
      live: (thread) => orchestratorChildState(thread) !== "reported",
    },
  });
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
 * The listed environments' projects the listing has no tracker for, as one key, empty when it
 * covers them all. A project added after the listing was read is one, until it is read again.
 */
export function unlistedTicketProjects(
  index: TicketListingIndex,
  projects: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly id: ProjectId }>,
  environmentIds: ReadonlyArray<string>,
): string {
  return projects
    .filter(
      (project) =>
        environmentIds.includes(project.environmentId) &&
        index.scopeFor([{ environmentId: project.environmentId, projectId: project.id }]) === null,
    )
    .map((project) => `${project.environmentId}:${project.id}`)
    .join("\n");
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

export const TICKET_STALLED_LABEL = msg({
  context: "mark on a ticket in progress that no conversation is working on",
})`Stalled`;

type StallableThread = ThreadListStatusInput & {
  readonly settledOverride: "settled" | "active" | null;
  readonly updatedAt: string;
};

/**
 * Whether a ticket shown In progress has nothing moving it: every conversation on it has no run
 * going, waits on nobody, and is settled or has been quiet for a day. A ticket with no
 * conversation, or one that was at work when its machine dropped off, is not called stalled.
 */
export function isTicketStalled(
  ticket: {
    readonly column: TicketColumn;
    readonly threads: ReadonlyArray<StallableThread>;
  },
  nowMs: number,
): boolean {
  if (ticket.column !== "inProgress") return false;
  return isTareTicketStalled(
    ticket.threads.map((thread) => {
      const status = resolveThreadListStatus(thread);
      const state = orchestratorChildState(thread);
      return {
        active:
          state === "needsYou" ||
          state === "working" ||
          status === "connecting" ||
          status === "reconnecting" ||
          status === "offline",
        settled: thread.settledOverride === "settled",
        updatedAtMs: Date.parse(thread.updatedAt),
      };
    }),
    nowMs,
  );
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
  grouped: ProjectTickets<T, unknown>,
): ProjectTicketSummary {
  const threads = new Set<T>([...grouped.other, ...grouped.delegated]);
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

/** Whether two references name one ticket. */
export function isSameTicket(
  a: Omit<TicketRef, "url" | "displayKey" | "title">,
  b: Omit<TicketRef, "url" | "displayKey" | "title">,
): boolean {
  return ticketIdentity(a) === ticketIdentity(b);
}

type ProjectMark = Pick<PendingThreadMark, "environmentId" | "projectId" | "issue">;

/**
 * The marks of ticket drafts still waiting to be sent. `draftProject` says where a mark's draft
 * sits now, or null once it is sent or gone. A draft moved to another project is no longer its
 * ticket's.
 */
export function waitingTicketDrafts<M extends ProjectMark>(
  marks: ReadonlyArray<M>,
  draftProject: (
    mark: M,
  ) => { readonly environmentId: string; readonly projectId: string } | null | undefined,
): ReadonlyArray<M & { readonly issue: NonNullable<M["issue"]> }> {
  return marks.filter((mark): mark is M & { readonly issue: NonNullable<M["issue"]> } => {
    if (mark.issue === undefined) return false;
    const project = draftProject(mark);
    return project?.environmentId === mark.environmentId && project.projectId === mark.projectId;
  });
}

/** What a mark needs done once its draft's first send has created the thread. */
export interface ThreadMarkEffects {
  /** Each resolves true when it took. */
  readonly setTag: (tag: ThreadTag) => Promise<boolean>;
  readonly linkIssue: (issue: NonNullable<PendingThreadMark["issue"]>) => Promise<boolean>;
  /** Where the ticket stands and where its tracker lets it go; null when it cannot be read. */
  readonly readTicket: (
    issue: NonNullable<PendingThreadMark["issue"]>,
  ) => Promise<{ readonly state: IssueState; readonly states: ReadonlyArray<IssueState> } | null>;
  readonly moveTicket: (
    issue: NonNullable<PendingThreadMark["issue"]>,
    state: string,
  ) => Promise<boolean>;
}

export type ThreadMarkOutcome =
  /** The tag or link did not take; keep the mark and try again later. */
  | { readonly applied: false }
  | {
      readonly applied: true;
      /** The state the ticket was moved to, or asked to move to when `moved` is false. */
      readonly startedAs: string | null;
      readonly moved: boolean;
    };

/**
 * Applies a draft's marks to the thread its first send created: the orchestrator tag, the ticket
 * link, and then, since a message has now been sent on it, the ticket's move from Backlog or
 * Ready to In progress. Opening a draft moves nothing; only the send does.
 */
export async function applyThreadMark(
  mark: Pick<PendingThreadMark, "tag" | "issue">,
  effects: ThreadMarkEffects,
): Promise<ThreadMarkOutcome> {
  const { tag, issue } = mark;
  const results = await Promise.all([
    tag === undefined ? true : effects.setTag(tag),
    issue === undefined ? true : effects.linkIssue(issue),
  ]);
  if (results.includes(false)) return { applied: false };
  if (issue === undefined) return { applied: true, startedAs: null, moved: false };
  const ticket = await effects.readTicket(issue);
  const next = ticket === null ? null : ticketStartState(ticket.state, ticket.states);
  if (next === null) return { applied: true, startedAs: null, moved: false };
  return { applied: true, startedAs: next, moved: await effects.moveTicket(issue, next) };
}

/**
 * The file behind a local ticket's `file://` link, which no browser opens: the app shows the
 * ticket itself and, where it can, reveals the file. Null for any other link.
 */
export function localTicketPath(ticket: {
  readonly tracker: string;
  readonly url: string;
}): string | null {
  if (ticket.tracker !== "local" || !ticket.url.startsWith("file://")) return null;
  try {
    const path = decodeURIComponent(new URL(ticket.url).pathname);
    return path.length > 0 ? path : null;
  } catch {
    return null;
  }
}

/** A project screen's column pills: what is moving first, then what waits, then what is done. */
export const TICKET_PILL_COLUMNS: ReadonlyArray<TicketColumn> = [
  "inProgress",
  "ready",
  "review",
  "backlog",
  "done",
];

// Open tickets are the board; closed ones only fill the Done pill.
const LISTED_OPEN_TICKETS = 100;
const LISTED_CLOSED_TICKETS = 20;

/** The listings a ticket board reads from each environment that serves issues. */
export function ticketListingTargets(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly input: IssueListInput }> {
  return environmentIds.flatMap((environmentId) => [
    { environmentId, input: { state: "open", limit: LISTED_OPEN_TICKETS } },
    { environmentId, input: { state: "closed", limit: LISTED_CLOSED_TICKETS } },
  ]);
}

/**
 * Whether to read the listing again for `unlisted` (`unlistedTicketProjects`): once for each new
 * set of projects it lacks. One gate is shared by every screen that lists tickets.
 */
export function createTicketListingReloadGate(): (unlisted: string) => boolean {
  let reloadedFor = "";
  return (unlisted) => {
    if (unlisted === "" || reloadedFor === unlisted) return false;
    reloadedFor = unlisted;
    return true;
  };
}

/** The reference a tracker reads a ticket by. */
export function ticketReference(ticket: Omit<TicketRef, "url" | "displayKey" | "title">): IssueRef {
  const { projectId, tracker, host, scope, key } = ticket;
  return { projectId, tracker, host, scope, key };
}

/** What a draft's mark keeps of the ticket it was started on. */
export function ticketMarkIssue(ticket: TicketRef): NonNullable<PendingThreadMark["issue"]> {
  const { tracker, host, scope, key, projectId, url, displayKey, title } = ticket;
  return { tracker, host, scope, key, projectId, url, displayKey, title };
}

const ORCHESTRATOR_MARK_TAG = ThreadTag.make(ORCHESTRATOR_THREAD_TAG);

/** The mark that makes the thread a draft's first send creates the project's orchestrator. */
export function orchestratorDraftMark(
  project: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
  draftId: string,
  createdAt: string,
): DraftThreadMark {
  return {
    environmentId: project.environmentId,
    projectId: project.projectId,
    draftId,
    createdAt,
    tag: ORCHESTRATOR_MARK_TAG,
  };
}

/** The mark that links the thread a draft's first send creates to `ticket`. */
export function ticketDraftMark(
  environmentId: EnvironmentId,
  ticket: TicketRef,
  draftId: string,
  createdAt: string,
): DraftThreadMark {
  return {
    environmentId,
    projectId: ticket.projectId,
    draftId,
    createdAt,
    issue: ticketMarkIssue(ticket),
  };
}

/** The project's orchestrator draft that is still an unsent draft, if one waits. */
export function waitingOrchestratorMark<M extends DraftThreadMark>(
  marks: ReadonlyArray<M>,
  project: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
  isDraft: (draftId: string) => boolean,
): M | undefined {
  return marks.find(
    (mark) =>
      mark.environmentId === project.environmentId &&
      mark.projectId === project.projectId &&
      mark.tag === ORCHESTRATOR_MARK_TAG &&
      mark.threadId === undefined &&
      isDraft(mark.draftId),
  );
}

/** A project's one-line status, each part to be resolved and joined by the client. */
export function projectTicketStatusParts(
  summary: ProjectTicketSummary,
): ReadonlyArray<string | Msg> {
  const parts: Array<string | Msg> = [];
  if (summary.needsYou > 0) {
    const count = summary.needsYou;
    parts.push(
      msg`${plural({ count }, { one: part`${{ count }} needs you`, other: part`${{ count }} need you` })}`,
    );
  }
  if (summary.inProgress > 0) parts.push(msg`${{ count: summary.inProgress }} in progress`);
  if (summary.review > 0) parts.push(msg`${{ count: summary.review }} in review`);
  if (summary.ready > 0) parts.push(msg`${{ count: summary.ready }} ready`);
  if (parts.length > 0) return parts;
  const count = summary.open;
  return [
    count > 0
      ? msg`${plural({ count }, { one: part`${{ count }} open ticket`, other: part`${{ count }} open tickets` })}`
      : msg("No open tickets"),
  ];
}

export type TicketActivityTone = "needsYou" | "working" | "muted";

/**
 * What a ticket's conversations are doing, as the line under it; `single` drops the counts, for
 * one conversation. Null says to show the caller's idle text instead.
 */
export function ticketActivityLine(
  threads: ReadonlyArray<ActivityThread>,
  single = false,
): { readonly text: string | Msg; readonly tone: TicketActivityTone } | null {
  const activity = ticketActivity(threads);
  const count = activity.conversations;
  if (activity.needsYou > 0) {
    return {
      tone: "needsYou",
      text: single
        ? msg("Needs you")
        : msg`${plural(
            { count },
            {
              one: part`Needs you · ${{ count }} conversation`,
              other: part`Needs you · ${{ count }} conversations`,
            },
          )}`,
    };
  }
  if (activity.working > 0) {
    return {
      tone: "working",
      text: single
        ? msg({ context: "a conversation's agent is at work" })`Working`
        : msg`${plural(
            { count },
            {
              one: part`Working · ${{ count }} conversation`,
              other: part`Working · ${{ count }} conversations`,
            },
          )}`,
    };
  }
  if (count === 0 || single) return null;
  return {
    tone: "muted",
    text: msg`${plural(
      { count },
      { one: part`${{ count }} conversation`, other: part`${{ count }} conversations` },
    )}`,
  };
}
