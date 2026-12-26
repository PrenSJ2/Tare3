import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadIssueLink } from "@t3tools/contracts/issue";
import type { ProviderUserInputAnswers } from "@t3tools/contracts/providerPolicy";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, type M } from "gt-i18n";

import { threadKey } from "./entities.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { resolvePendingUserInputAnswer } from "./pendingUserInput.ts";
import type {
  PendingThreadRequests,
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "./threadRequests.ts";

/**
 * How soon a waiting conversation needs the developer, lowest first: a tool call the agent is
 * blocked on, then a question its run waits on, then a question or task it keeps working past.
 */
export type NeedsYouUrgency = 0 | 1 | 2;

export interface NeedsYouThread {
  readonly thread: EnvironmentThreadShell;
  readonly urgency: NeedsYouUrgency;
  /** When the oldest thing it waits on was asked, as an ISO stamp. */
  readonly waitingSince: string;
  /** The ticket the conversation works on: its own link, else the nearest ancestor's. */
  readonly issue: ThreadIssueLink | null;
}

type UrgencyInput = Pick<
  EnvironmentThreadShell,
  "hasPendingApprovals" | "hasPendingUserInput" | "archivedAt" | "deletedAt" | "source"
>;

/** Null when the thread waits on nothing the developer can answer. */
function needsYouUrgency(thread: UrgencyInput): NeedsYouUrgency | null {
  if (thread.archivedAt !== null || thread.deletedAt !== null) return null;
  if (thread.hasPendingApprovals) return 0;
  if (!thread.hasPendingUserInput) return null;
  const request = thread.source.pendingRuntimeRequest;
  return request?.kind === "user_input" && request.blocking !== false ? 1 : 2;
}

function waitingSince(thread: EnvironmentThreadShell): string {
  const request = thread.source.pendingRuntimeRequest;
  if (request !== null) return DateTime.formatIso(request.createdAt);
  return thread.pendingUserInputAt ?? thread.updatedAt;
}

// Subagents and forks rarely carry their own link; the ticket belongs to the conversation they serve.
const MAX_ANCESTORS = 8;

function issueOf(
  thread: EnvironmentThreadShell,
  byKey: ReadonlyMap<string, EnvironmentThreadShell>,
): ThreadIssueLink | null {
  let current: EnvironmentThreadShell | undefined = thread;
  for (let depth = 0; current !== undefined && depth <= MAX_ANCESTORS; depth += 1) {
    const linked = current.issues?.[0];
    if (linked !== undefined) return linked;
    const parentId = current.lineage.parentThreadId;
    if (parentId === null || parentId === current.id) return null;
    current = byKey.get(threadKey({ environmentId: current.environmentId, threadId: parentId }));
  }
  return null;
}

/** The conversations waiting on the developer, most urgent first and, within that, longest waiting. */
export function selectNeedsYouThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<NeedsYouThread> {
  const waiting: Array<{ thread: EnvironmentThreadShell; urgency: NeedsYouUrgency }> = [];
  for (const thread of threads) {
    const urgency = needsYouUrgency(thread);
    if (urgency !== null) waiting.push({ thread, urgency });
  }
  if (waiting.length === 0) return [];
  const byKey = new Map(
    threads.map((thread) => [
      threadKey({ environmentId: thread.environmentId, threadId: thread.id }),
      thread,
    ]),
  );
  return waiting
    .map(({ thread, urgency }) => ({
      thread,
      urgency,
      waitingSince: waitingSince(thread),
      issue: issueOf(thread, byKey),
    }))
    .sort(
      (left, right) =>
        left.urgency - right.urgency || left.waitingSince.localeCompare(right.waitingSince),
    );
}

interface NeedsYouEntryBase {
  readonly key: string;
  readonly thread: ScopedThreadRef;
  readonly threadTitle: string;
  readonly projectTitle: string | null;
  readonly issue: ThreadIssueLink | null;
  readonly urgency: NeedsYouUrgency;
  readonly waitingSince: string;
}

/**
 * One row of the list. `waiting` stands in while the thread's detail loads, and for waits that
 * have no card to answer (a task only the developer can finish): those offer only Open.
 */
export type NeedsYouEntry =
  | (NeedsYouEntryBase & { readonly kind: "approval"; readonly approval: ThreadPendingApproval })
  | (NeedsYouEntryBase & { readonly kind: "question"; readonly request: ThreadPendingUserInput })
  | (NeedsYouEntryBase & { readonly kind: "waiting" });

/**
 * A memory proposal, skill draft or other decision another feature asks the developer to make.
 * Labels arrive translated: the source owns its copy.
 */
export type NeedsYouDecisionKind = "trait" | "lesson" | "skill" | "memory";

export interface NeedsYouDecision {
  readonly key: string;
  readonly kind: NeedsYouDecisionKind;
  /** Where it applies, such as a project's name; null when it applies everywhere. */
  readonly where: string | null;
  readonly text: string;
  readonly raisedAt: string;
  readonly actions: ReadonlyArray<NeedsYouDecisionAction>;
}

/** A line the developer types in the row before an action runs. Copy arrives translated. */
export interface NeedsYouDecisionPrompt {
  readonly label: string;
  readonly placeholder: string;
  /** A blank line still runs the action. */
  readonly optional: boolean;
}

export interface NeedsYouDecisionAction {
  readonly id: string;
  readonly label: string;
  readonly primary?: boolean;
  /** Set when pressing the action opens a field first; `run` then gets what was typed. */
  readonly prompt?: NeedsYouDecisionPrompt;
  /** A surface with no field, such as the watch, runs a prompting action with no text. */
  readonly run: (text?: string) => Promise<unknown>;
}

/** What to hand `run` for a typed line, or null while the prompt still needs an answer. */
export function needsYouPromptText(prompt: NeedsYouDecisionPrompt, typed: string): string | null {
  const text = typed.trim();
  return text === "" && !prompt.optional ? null : text;
}

/** The decisions under one heading of the list. */
export interface NeedsYouDecisionGroup {
  readonly key: string;
  readonly kind: NeedsYouDecisionKind;
  /** The project a group of memory is for; null for memory that applies everywhere and for the other kinds. */
  readonly where: string | null;
  readonly decisions: ReadonlyArray<NeedsYouDecision>;
}

const DECISION_KIND_ORDER: ReadonlyArray<NeedsYouDecisionKind> = [
  "trait",
  "lesson",
  "skill",
  "memory",
];

/**
 * The decisions by kind, memory split by project, in the order each group first appears. A
 * group's decisions keep the order they came in.
 */
export function groupNeedsYouDecisions(
  decisions: ReadonlyArray<NeedsYouDecision>,
): ReadonlyArray<NeedsYouDecisionGroup> {
  const groups = new Map<string, NeedsYouDecisionGroup & { decisions: NeedsYouDecision[] }>();
  for (const decision of decisions) {
    const where = decision.kind === "memory" ? decision.where : null;
    const key = where === null ? decision.kind : `memory:${where}`;
    const group = groups.get(key);
    if (group === undefined)
      groups.set(key, { key, kind: decision.kind, where, decisions: [decision] });
    else group.decisions.push(decision);
  }
  return [...groups.values()].sort(
    (left, right) =>
      DECISION_KIND_ORDER.indexOf(left.kind) - DECISION_KIND_ORDER.indexOf(right.kind),
  );
}

/** What one decision is, for a surface that shows it alone, such as the watch. */
export function needsYouDecisionKindLabel(kind: NeedsYouDecisionKind, resolve: M): string {
  switch (kind) {
    case "trait":
      return resolve(msg({ context: "kind of decision, something learned about the user" })`Trait`);
    case "lesson":
      return resolve(msg({ context: "kind of decision, a rule proposed for CLAUDE.md" })`Lesson`);
    case "skill":
      return resolve(msg({ context: "kind of decision, a drafted skill" })`Skill draft`);
    case "memory":
      return resolve(msg({ context: "kind of decision, a fact proposed for memory" })`Memory`);
  }
}

/** A group's heading: "Traits · Everywhere", "Memory · nearbound". */
export function needsYouDecisionGroupTitle(
  group: Pick<NeedsYouDecisionGroup, "kind" | "where">,
  resolve: M,
): string {
  switch (group.kind) {
    case "trait":
      return resolve(
        msg({
          context: "heading: things learned about the user, which apply in every project",
        })`Traits · Everywhere`,
      );
    case "lesson":
      return resolve(msg({ context: "heading: rules proposed for CLAUDE.md" })`Lessons`);
    case "skill":
      return resolve(msg({ context: "heading: skills tare drafted" })`Skill drafts`);
    case "memory": {
      const memory = resolve(msg({ context: "heading: facts proposed for memory" })`Memory`);
      return group.where === null ? memory : `${memory} · ${group.where}`;
    }
  }
}

/** What a row says above its text that its group's heading does not: where a lesson was learned. */
export const needsYouDecisionNote = (decision: Pick<NeedsYouDecision, "kind" | "where">) =>
  decision.kind === "memory" ? null : decision.where;

/** The badge reads `decisionsAtom` whenever the app runs, so it must not open a subscription of its own. */
export interface NeedsYouDecisionSource {
  readonly id: string;
  readonly decisionsAtom: Atom.Atom<ReadonlyArray<NeedsYouDecision>>;
}

const NO_DECISIONS: ReadonlyArray<NeedsYouDecision> = [];

/** Where features register what they need the developer to decide. Empty until one does. */
export function createNeedsYouDecisions() {
  const sourcesAtom = Atom.make<ReadonlyArray<NeedsYouDecisionSource>>([]).pipe(
    Atom.keepAlive,
    Atom.withLabel("needs-you-decision-sources"),
  );
  const decisionsAtom = Atom.make((get): ReadonlyArray<NeedsYouDecision> => {
    const sources = get(sourcesAtom);
    if (sources.length === 0) return NO_DECISIONS;
    return sources
      .flatMap((source) => get(source.decisionsAtom))
      .sort((left, right) => left.raisedAt.localeCompare(right.raisedAt));
  }).pipe(Atom.withLabel("needs-you-decisions"));
  /** Adds `source`, replacing one with the same id. Returns its removal. */
  const register = (registry: AtomRegistry.AtomRegistry, source: NeedsYouDecisionSource) => {
    registry.update(sourcesAtom, (sources) => [
      ...sources.filter((candidate) => candidate.id !== source.id),
      source,
    ]);
    return () =>
      registry.update(sourcesAtom, (sources) =>
        sources.filter((candidate) => candidate !== source),
      );
  };
  return { decisionsAtom, register };
}

const sameThreads = (left: ReadonlyArray<NeedsYouThread>, right: ReadonlyArray<NeedsYouThread>) =>
  left.length === right.length &&
  left.every((entry, index) => {
    const other = right[index]!;
    return (
      entry.thread === other.thread &&
      entry.urgency === other.urgency &&
      entry.waitingSince === other.waitingSince &&
      entry.issue === other.issue
    );
  });

const sameEntry = (left: NeedsYouEntry, right: NeedsYouEntry) =>
  left.key === right.key &&
  left.kind === right.kind &&
  left.threadTitle === right.threadTitle &&
  left.projectTitle === right.projectTitle &&
  left.issue === right.issue &&
  left.urgency === right.urgency &&
  left.waitingSince === right.waitingSince &&
  (left.kind !== "approval" || right.kind !== "approval" || left.approval === right.approval) &&
  (left.kind !== "question" || right.kind !== "question" || left.request === right.request);

/**
 * `countAtom` reads thread shells only, so the badge costs no traffic. `entriesAtom` subscribes
 * to the detail of each waiting thread, and only those, for the question it asks: mount it only
 * while the list is on screen.
 */
export function createNeedsYouAtoms(input: {
  readonly threadShellsAtom: Atom.Atom<ReadonlyArray<EnvironmentThreadShell>>;
  readonly pendingRequestsAtom: (ref: ScopedThreadRef) => Atom.Atom<PendingThreadRequests | null>;
  readonly projectAtom: (ref: ScopedProjectRef) => Atom.Atom<{ readonly title: string } | null>;
  readonly decisionsAtom: Atom.Atom<ReadonlyArray<NeedsYouDecision>>;
}) {
  const threadsAtom = Atom.make((get) => selectNeedsYouThreads(get(input.threadShellsAtom))).pipe(
    Atom.withEquality(sameThreads),
    Atom.withLabel("needs-you-threads"),
  );
  const countAtom = Atom.make(
    (get) => get(threadsAtom).length + get(input.decisionsAtom).length,
  ).pipe(Atom.withLabel("needs-you-count"));

  let previous: ReadonlyArray<NeedsYouEntry> = [];
  const entriesAtom = Atom.make((get): ReadonlyArray<NeedsYouEntry> => {
    const next = get(threadsAtom).flatMap(({ thread, urgency, waitingSince, issue }) => {
      const ref = { environmentId: thread.environmentId, threadId: thread.id };
      const base = {
        thread: ref,
        threadTitle: thread.title,
        projectTitle:
          get(
            input.projectAtom({ environmentId: thread.environmentId, projectId: thread.projectId }),
          )?.title ?? null,
        issue,
        urgency,
        waitingSince,
      };
      const key = threadKey(ref);
      const requests = get(input.pendingRequestsAtom(ref));
      const entries: NeedsYouEntry[] = [
        ...(requests?.approvals ?? []).map((approval) => ({
          ...base,
          key: `${key}:${approval.requestId}`,
          kind: "approval" as const,
          approval,
        })),
        ...(requests?.userInputs ?? []).map((request) => ({
          ...base,
          key: `${key}:${request.requestId}`,
          kind: "question" as const,
          request,
        })),
      ];
      return entries.length > 0 ? entries : [{ ...base, key, kind: "waiting" as const }];
    });
    // Rows keep their identity while their content holds, so a streaming thread does not
    // re-render the rows beside it.
    const reused = next.map((entry) => previous.find((old) => sameEntry(old, entry)) ?? entry);
    if (
      reused.length === previous.length &&
      reused.every((entry, index) => entry === previous[index])
    ) {
      return previous;
    }
    previous = reused;
    return reused;
  }).pipe(Atom.withLabel("needs-you-entries"));

  return { threadsAtom, countAtom, entriesAtom, decisionsAtom: input.decisionsAtom };
}

/** "tare · #2 Watch app on visi": the project, then the ticket the conversation works on. */
export function needsYouWhere(
  entry: Pick<NeedsYouEntryBase, "projectTitle" | "issue" | "threadTitle">,
): string {
  const ticket = entry.issue ? `${entry.issue.displayKey} ${entry.issue.title}` : entry.threadTitle;
  return entry.projectTitle ? `${entry.projectTitle} · ${ticket}` : ticket;
}

/** A question answerable from the list: one question, one pick or a typed line. */
export interface NeedsYouQuickReply {
  readonly questionId: string;
  readonly question: string;
  readonly options: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly acceptsText: boolean;
}

export function needsYouQuickReply(request: ThreadPendingUserInput): NeedsYouQuickReply | null {
  if (request.responseCapability === "not_resumable") return null;
  if (request.questions.length !== 1) return null;
  const question = request.questions[0]!;
  if (question.multiSelect) return null;
  const acceptsText = question.allowCustomAnswer !== false;
  if (!acceptsText && question.options.length === 0) return null;
  return {
    questionId: question.id,
    question: question.question,
    options: question.options.map((option) => ({
      label: option.label,
      value: option.value ?? option.label,
    })),
    acceptsText,
  };
}

/** The answers to send for a pick or a typed line, or null when that does not answer it. */
export function needsYouQuickReplyAnswers(
  request: ThreadPendingUserInput,
  reply: { readonly option: string } | { readonly text: string },
): ProviderUserInputAnswers | null {
  const question = request.questions.length === 1 ? request.questions[0] : undefined;
  if (question === undefined) return null;
  // A question with a prefilled answer keeps typed text as is, so a blank line is checked here.
  if ("text" in reply && reply.text.trim() === "") return null;
  const answer = resolvePendingUserInputAnswer(
    question,
    "option" in reply ? { selectedOptionValues: [reply.option] } : { customAnswer: reply.text },
  );
  return answer === null || answer === "" ? null : { [question.id]: answer };
}
