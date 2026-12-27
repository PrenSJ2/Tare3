import type {
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
} from "@t3tools/contracts/providerPolicy";

import {
  needsYouQuickReply,
  needsYouQuickReplyAnswers,
  type NeedsYouDecision,
  type NeedsYouDecisionAction,
  type NeedsYouEntry,
} from "./needsYou.ts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "./runtime.ts";
import { approvalTextParts } from "./threadRequests.ts";
import type { WatchConversation, WatchTalk } from "./watchTalk.ts";

/**
 * What the phone sends the Apple Watch: Needs you, already translated and cut to fit. The watch
 * app (apps/mobile/watch/Shared/NeedsYouSnapshot.swift), which both mobile clients embed, decodes
 * this shape; bump `v` on any change it could not read. A field either end may leave out needs no
 * bump: an older watch ignores it, and the watch hides what an older phone does not send.
 */
const WATCH_SNAPSHOT_VERSION = 1;

/** WatchConnectivity carries tens of kilobytes; these keep a snapshot well under that. */
export const WATCH_MAX_ITEMS = 24;
export const WATCH_MAX_HANDLED = 16;
export const WATCH_MAX_TEXT = 280;
const WATCH_MAX_LABEL = 40;
const WATCH_MAX_TITLE = 120;
// The phone's list shows up to four picks inline; more read better in the conversation.
const WATCH_MAX_OPTIONS = 4;

export type WatchActionTone = "primary" | "secondary";

export interface WatchAction {
  /** `approve:<decision>`, `option:<n>` (the nth pick), `text` (a typed line) or `decide:<id>`. */
  readonly id: string;
  readonly label: string;
  readonly tone: WatchActionTone;
}

export interface WatchItem {
  /** The phone's row key; replies name it. */
  readonly id: string;
  readonly kind: "approval" | "question" | "waiting" | "decision";
  readonly project: string | null;
  readonly title: string;
  readonly text: string;
  /** ISO stamp of when it started waiting. */
  readonly since: string;
  /** A tool call the agent is blocked on. */
  readonly urgent: boolean;
  readonly actions: ReadonlyArray<WatchAction>;
  /** Why the actions are missing, or what went wrong with the last answer from the watch. */
  readonly note: string | null;
}

export interface WatchSnapshot {
  readonly v: typeof WATCH_SNAPSHOT_VERSION;
  /** Everything waiting, including what did not fit in `items`. */
  readonly count: number;
  readonly items: ReadonlyArray<WatchItem>;
  /**
   * The watch's latest replies the phone has finished with, whatever came of them. The watch
   * shows an answered row as sent until its reply is listed here or the row drops out.
   */
  readonly handled: ReadonlyArray<string>;
  /** What the watch may talk to; see watchTalk.ts. */
  readonly conversations?: ReadonlyArray<WatchConversation>;
  /** Where the last spoken message stands. */
  readonly talk?: WatchTalk;
}

/** Copy the snapshot needs, translated by the caller. */
export interface WatchSnapshotLabels {
  readonly allowOnce: string;
  readonly decline: string;
  readonly reply: string;
  readonly waiting: string;
  readonly askingSomething: string;
  readonly agentStopped: string;
  readonly openOnPhone: string;
  readonly cannotRespond: string;
  readonly pushHooksQuestion: string;
  readonly decisionKind: (kind: NeedsYouDecision["kind"]) => string;
}

export interface WatchSnapshotInput {
  readonly entries: ReadonlyArray<NeedsYouEntry>;
  readonly decisions: ReadonlyArray<NeedsYouDecision>;
  readonly labels: WatchSnapshotLabels;
  /** Whether this phone may answer in the entry's environment. */
  readonly canRespond: (entry: NeedsYouEntry) => boolean;
  /** The last failed answer from the watch, by item id. */
  readonly failures?: ReadonlyMap<string, string>;
  /** Reply ids the phone has finished with, oldest first. */
  readonly handled?: ReadonlyArray<string>;
  readonly conversations?: ReadonlyArray<WatchConversation>;
}

export const clipWatchText = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

function entryTitle(entry: NeedsYouEntry): string {
  return entry.issue ? `${entry.issue.displayKey} ${entry.issue.title}` : entry.threadTitle;
}

function approvalItem(
  entry: Extract<NeedsYouEntry, { kind: "approval" }>,
  labels: WatchSnapshotLabels,
  canRespond: boolean,
) {
  const { approval } = entry;
  const text = approval.pushHooks
    ? labels.pushHooksQuestion
    : approvalTextParts(approval.detail || approval.requestKind)
        .parts.map((part) => part.text)
        .join("");
  const live = approval.responseCapability === "live";
  const options = (
    approval.options ?? [
      { decision: "accept" as const, label: labels.allowOnce },
      { decision: "decline" as const, label: labels.decline },
    ]
  ).filter((option) => option.decision === "accept" || option.decision === "decline");
  const actions: WatchAction[] =
    live && canRespond
      ? options.map((option) => ({
          id: `approve:${option.decision}`,
          label: clipWatchText(option.label, WATCH_MAX_LABEL),
          tone: option.decision === "accept" ? "primary" : "secondary",
        }))
      : [];
  const note = !live ? labels.agentStopped : !canRespond ? labels.cannotRespond : null;
  return { text, actions, note };
}

function questionItem(
  entry: Extract<NeedsYouEntry, { kind: "question" }>,
  labels: WatchSnapshotLabels,
  canRespond: boolean,
) {
  const quick = needsYouQuickReply(entry.request);
  const text = quick?.question ?? entry.request.questions[0]?.question ?? labels.askingSomething;
  const actions: WatchAction[] = [];
  if (canRespond && quick !== null) {
    if (quick.options.length <= WATCH_MAX_OPTIONS) {
      quick.options.forEach((option, index) =>
        actions.push({
          id: `option:${index}`,
          label: clipWatchText(option.label, WATCH_MAX_LABEL),
          tone: "secondary",
        }),
      );
    }
    if (quick.acceptsText) actions.push({ id: "text", label: labels.reply, tone: "primary" });
  }
  const note = !canRespond
    ? labels.cannotRespond
    : actions.length === 0
      ? labels.openOnPhone
      : null;
  return { text, actions, note };
}

function entryItem(
  entry: NeedsYouEntry,
  input: WatchSnapshotInput,
): Omit<WatchItem, "note"> & { note: string | null } {
  const canRespond = input.canRespond(entry);
  const body =
    entry.kind === "approval"
      ? approvalItem(entry, input.labels, canRespond)
      : entry.kind === "question"
        ? questionItem(entry, input.labels, canRespond)
        : { text: input.labels.waiting, actions: [], note: null };
  return {
    id: entry.key,
    kind: entry.kind,
    project: entry.projectTitle,
    title: clipWatchText(entryTitle(entry), WATCH_MAX_TITLE),
    since: entry.waitingSince,
    urgent: entry.urgency === 0,
    ...body,
    text: clipWatchText(body.text, WATCH_MAX_TEXT),
  };
}

function decisionItem(decision: NeedsYouDecision, labels: WatchSnapshotLabels) {
  return {
    id: decision.key,
    kind: "decision" as const,
    project: decision.where,
    title: labels.decisionKind(decision.kind),
    text: clipWatchText(decision.text, WATCH_MAX_TEXT),
    since: decision.raisedAt,
    urgent: false,
    actions: decision.actions.map((action): WatchAction => ({
      id: `decide:${action.id}`,
      label: clipWatchText(action.label, WATCH_MAX_LABEL),
      tone: action.primary ? "primary" : "secondary",
    })),
    note: null,
  };
}

/** Needs you as the watch shows it: conversations first, most urgent first, then decisions. */
export function encodeWatchSnapshot(input: WatchSnapshotInput): WatchSnapshot {
  const all = [
    ...input.entries.map((entry) => entryItem(entry, input)),
    ...input.decisions.map((decision) => decisionItem(decision, input.labels)),
  ];
  return {
    v: WATCH_SNAPSHOT_VERSION,
    count: all.length,
    items: all.slice(0, WATCH_MAX_ITEMS).map((item) => {
      const failure = input.failures?.get(item.id);
      return failure === undefined
        ? item
        : { ...item, note: clipWatchText(failure, WATCH_MAX_TEXT) };
    }),
    handled: (input.handled ?? []).slice(-WATCH_MAX_HANDLED),
    ...(input.conversations === undefined ? {} : { conversations: input.conversations }),
  };
}

/**
 * The JSON the watch receives, stamped with when it was sent (ISO). Compare snapshots before stamping:
 * the stamp alone is no reason to send again.
 */
export function serializeWatchSnapshot(snapshot: WatchSnapshot, sentAt: string): string {
  return JSON.stringify({ ...snapshot, sentAt });
}

/** What the watch sends back: an action from an item, and the typed line for `text`. */
export interface WatchReply {
  /** Names this reply, so the phone can say it is done with it and drop repeats. */
  readonly replyId?: string;
  readonly itemId: string;
  readonly actionId: string;
  readonly text?: string;
}

/** Null for anything that is not a reply this version of the app understands. */
export function decodeWatchReply(raw: string): WatchReply | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { v, replyId, itemId, actionId, text } = value as Record<string, unknown>;
  if (v !== WATCH_SNAPSHOT_VERSION) return null;
  if (typeof itemId !== "string" || typeof actionId !== "string") return null;
  if (text !== undefined && text !== null && typeof text !== "string") return null;
  if (replyId !== undefined && replyId !== null && typeof replyId !== "string") return null;
  return {
    ...(typeof replyId === "string" ? { replyId } : {}),
    itemId,
    actionId,
    ...(typeof text === "string" ? { text } : {}),
  };
}

/** A watch reply turned into what the phone's own buttons would do. */
export type WatchCommand =
  | {
      readonly kind: "approval";
      readonly entry: Extract<NeedsYouEntry, { kind: "approval" }>;
      readonly decision: ProviderApprovalDecision;
    }
  | {
      readonly kind: "answer";
      readonly entry: Extract<NeedsYouEntry, { kind: "question" }>;
      readonly answers: ProviderUserInputAnswers;
    }
  | { readonly kind: "decision"; readonly action: NeedsYouDecisionAction };

/**
 * Resolves a reply against Needs you as it is now, not as the watch saw it: an item answered
 * elsewhere in the meantime, an action no longer offered, or a conversation this phone may not
 * answer in, comes back null.
 */
export function resolveWatchReply(
  reply: WatchReply,
  state: {
    readonly entries: ReadonlyArray<NeedsYouEntry>;
    readonly decisions: ReadonlyArray<NeedsYouDecision>;
    readonly canRespond: (entry: NeedsYouEntry) => boolean;
  },
): WatchCommand | null {
  const entry = state.entries.find((candidate) => candidate.key === reply.itemId);
  if (entry !== undefined && !state.canRespond(entry)) return null;
  if (entry?.kind === "approval") {
    const decision = reply.actionId.startsWith("approve:")
      ? reply.actionId.slice("approve:".length)
      : null;
    if (decision !== "accept" && decision !== "decline") return null;
    if (entry.approval.responseCapability !== "live") return null;
    const offered = entry.approval.options;
    if (offered !== undefined && !offered.some((option) => option.decision === decision)) {
      return null;
    }
    return { kind: "approval", entry, decision };
  }
  if (entry?.kind === "question") {
    const quick = needsYouQuickReply(entry.request);
    if (quick === null) return null;
    let answer: { option: string } | { text: string } | null = null;
    if (reply.actionId === "text" && quick.acceptsText && reply.text !== undefined) {
      answer = { text: reply.text };
    } else if (/^option:\d+$/.test(reply.actionId)) {
      const option = quick.options[Number(reply.actionId.slice("option:".length))];
      if (option !== undefined) answer = { option: option.value };
    }
    const answers = answer === null ? null : needsYouQuickReplyAnswers(entry.request, answer);
    return answers === null ? null : { kind: "answer", entry, answers };
  }
  if (entry !== undefined) return null;
  const decision = state.decisions.find((candidate) => candidate.key === reply.itemId);
  const action = reply.actionId.startsWith("decide:")
    ? decision?.actions.find((candidate) => `decide:${candidate.id}` === reply.actionId)
    : undefined;
  return action === undefined ? null : { kind: "decision", action };
}

/** What the phone has to tell the watch about its replies, sent with the next snapshot. */
export interface WatchReplyLedger {
  /** The last failed answer from the watch, by item id. */
  readonly failures: ReadonlyMap<string, string>;
  /** Reply ids the phone has finished with, oldest first. */
  readonly handled: ReadonlyArray<string>;
}

export const EMPTY_WATCH_REPLY_LEDGER: WatchReplyLedger = { failures: new Map(), handled: [] };

export interface WatchReplyRunnerOptions {
  /** Needs you as it is when a reply arrives, not as it was when the listener started. */
  readonly read: () => Parameters<typeof resolveWatchReply>[1];
  readonly respondToApproval: (
    entry: Extract<NeedsYouEntry, { kind: "approval" }>,
    decision: ProviderApprovalDecision,
  ) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly respondToUserInput: (
    entry: Extract<NeedsYouEntry, { kind: "question" }>,
    answers: ProviderUserInputAnswers,
  ) => Promise<AtomCommandResult<unknown, unknown>>;
  /** Shown on the watch's row when a failure carries no message of its own. */
  readonly answerFailed: string;
  readonly decisionFailed: string;
  readonly update: (change: (ledger: WatchReplyLedger) => WatchReplyLedger) => void;
  /**
   * Takes a reply that is something said to a conversation rather than an answer to Needs you, and
   * reports whether it took it. Runs before the reply-id check, because the watch repeats its ask
   * for where a spoken message stands.
   */
  readonly onSpoken?: (reply: WatchReply) => boolean;
}

/**
 * Runs each raw reply from the watch through the command the phone's own button runs, and
 * records what came of it for the next snapshot. A reply delivered twice (by message, then again
 * by queue) runs once.
 */
export function createWatchReplyRunner(options: WatchReplyRunnerOptions): (raw: string) => void {
  const seen = new Set<string>();
  const finish = (replyId: string | undefined) => {
    if (replyId === undefined) return;
    options.update((ledger) => ({
      ...ledger,
      handled: [...ledger.handled.filter((id) => id !== replyId), replyId].slice(
        -WATCH_MAX_HANDLED,
      ),
    }));
  };
  const settle = (itemId: string, error: string | null) =>
    options.update((ledger) => {
      if (error === null && !ledger.failures.has(itemId)) return ledger;
      const failures = new Map(ledger.failures);
      if (error === null) failures.delete(itemId);
      else failures.set(itemId, error);
      return { ...ledger, failures };
    });
  return (raw) => {
    const reply = decodeWatchReply(raw);
    if (reply === null) return;
    if (options.onSpoken?.(reply) === true) return;
    if (reply.replyId !== undefined) {
      if (seen.has(reply.replyId)) return;
      seen.add(reply.replyId);
    }
    const command = resolveWatchReply(reply, options.read());
    if (command === null) {
      // Nothing to run; the watch gets its buttons back for whatever the row offers now.
      finish(reply.replyId);
      return;
    }
    if (command.kind === "decision") {
      // A decision can stay listed after its action runs (Review only opens the Library).
      command.action.run().then(
        () => {
          settle(reply.itemId, null);
          finish(reply.replyId);
        },
        (cause: unknown) => {
          settle(reply.itemId, cause instanceof Error ? cause.message : options.decisionFailed);
          finish(reply.replyId);
        },
      );
      return;
    }
    const run =
      command.kind === "approval"
        ? options.respondToApproval(command.entry, command.decision)
        : options.respondToUserInput(command.entry, command.answers);
    void run.then((result) => {
      const failed = result._tag === "Failure" && !isAtomCommandInterrupted(result);
      const failure = failed ? squashAtomCommandFailure(result) : null;
      const error = !failed
        ? null
        : failure instanceof Error
          ? failure.message
          : options.answerFailed;
      settle(reply.itemId, error);
      // An answered row drops out of Needs you on its own; until then the watch keeps it as
      // sent, so it is not answered twice. A failed one gets its buttons back with the error.
      if (error !== null || result._tag !== "Success") finish(reply.replyId);
    });
  };
}

/** Whether a paired Apple Watch has the app, as the phone's WatchConnectivity session reports it. */
export interface WatchLinkState {
  readonly supported: boolean;
  readonly paired: boolean;
  readonly installed: boolean;
  readonly reachable: boolean;
}

const NO_WATCH: WatchLinkState = {
  supported: false,
  paired: false,
  installed: false,
  reachable: false,
};

/**
 * The watch link as a store for `useSyncExternalStore`: the snapshot stays the same object until
 * the native session reports a change. `source` is null where there is no watch to talk to
 * (Android, or a build without the native module).
 */
export function createWatchLinkStore(
  source: {
    readonly read: () => WatchLinkState;
    readonly listen: (onChange: () => void) => () => void;
  } | null,
) {
  const read = () => source?.read() ?? NO_WATCH;
  let state: WatchLinkState | undefined;
  const refresh = (onChange: () => void) => {
    const latest = read();
    if (
      state !== undefined &&
      latest.paired === state.paired &&
      latest.installed === state.installed &&
      latest.reachable === state.reachable
    ) {
      return;
    }
    state = latest;
    onChange();
  };
  return {
    getSnapshot: (): WatchLinkState => (state ??= read()),
    subscribe(onChange: () => void): () => void {
      if (source === null) return () => {};
      const stop = source.listen(() => refresh(onChange));
      // A change between the first read and this subscription would otherwise be missed.
      refresh(onChange);
      return stop;
    },
  };
}
