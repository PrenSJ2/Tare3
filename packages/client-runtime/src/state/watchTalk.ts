import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { readAloudText, splitReadAloudSpans } from "@t3tools/shared/read-aloud";
import type { M } from "gt-i18n";

import { parseThreadKey, threadKey } from "./entities.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { THREAD_STATUS_TEXT } from "./threadActivityAnnouncement.ts";
import { sortThreads } from "./threadSort.ts";
import { isOrchestratorThread, threadDisplayTitle } from "./tickets.ts";
import { clipWatchText, type WatchItem, type WatchReply } from "./watchNeedsYou.ts";

/**
 * Talking to a conversation from the watch: a spoken message goes to the phone as text, and the
 * phone sends back where it stands and, once the agent is done, a short reply to speak.
 */

const MAX_CONVERSATIONS = 12;
const MAX_GENERAL = 4;
const MAX_CONVERSATION_TITLE = 80;
const MAX_CONVERSATION_PROJECT = 40;
/** About half a minute of speech. */
export const WATCH_MAX_REPLY = 500;

export interface WatchConversation {
  /** Never a Needs you row's id, so a spoken message cannot name an approval. */
  readonly id: string;
  readonly project: string | null;
  readonly title: string;
  /** The project's general conversation. */
  readonly general: boolean;
}

export interface WatchTalk {
  /** The reply id the watch gave the spoken message. */
  readonly id: string;
  readonly conversationId: string;
  readonly state: "queued" | "working" | "waiting" | "done" | "failed";
  /** What to show, and to speak for `waiting` and `done`: the reply, the question or the state. */
  readonly text: string;
  /** The conversation holds more than `text`. */
  readonly more: boolean;
  /** The Needs you row to answer while `waiting`. */
  readonly itemId: string | null;
}

const CONVERSATION_PREFIX = "talk:";

const watchConversationId = (ref: ScopedThreadRef) => `${CONVERSATION_PREFIX}${threadKey(ref)}`;

/** The conversations the user last wrote in, then projects' general conversations. */
export function selectWatchConversations(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projectTitle: (ref: ScopedProjectRef) => string | null;
  /** Whether this phone may send in the thread's environment. */
  readonly canSend: (thread: EnvironmentThreadShell) => boolean;
  readonly resolve: M;
}): ReadonlyArray<WatchConversation> {
  const sorted = sortThreads(input.threads.filter(input.canSend), "updated_at");
  const general = sorted.filter(isOrchestratorThread).slice(0, MAX_GENERAL);
  const recent = sorted
    .filter((thread) => !isOrchestratorThread(thread))
    .slice(0, MAX_CONVERSATIONS - general.length);
  return [...recent, ...general].map((thread) => {
    const { environmentId } = thread;
    const parentId = thread.lineage.parentThreadId;
    const parent = input.threads.find(
      (candidate) => candidate.id === parentId && candidate.environmentId === environmentId,
    );
    const project = input.projectTitle({ environmentId, projectId: thread.projectId });
    return {
      id: watchConversationId({ environmentId, threadId: thread.id }),
      project: project === null ? null : clipWatchText(project, MAX_CONVERSATION_PROJECT),
      title: clipWatchText(
        input.resolve(threadDisplayTitle(thread, parent)),
        MAX_CONVERSATION_TITLE,
      ),
      general: isOrchestratorThread(thread),
    };
  });
}

/** `follow` asks where a message sent earlier stands: the phone may have restarted since. */
export type WatchTalkRequest = {
  readonly id: string;
  readonly conversationId: string;
  readonly thread: ScopedThreadRef;
} & ({ readonly kind: "talk"; readonly text: string } | { readonly kind: "follow" });

/** Null for a reply that is not about a conversation. */
export function decodeWatchTalk(reply: WatchReply): WatchTalkRequest | null {
  const { replyId: id, itemId: conversationId, actionId } = reply;
  if (!id || !conversationId.startsWith(CONVERSATION_PREFIX)) return null;
  let thread: ScopedThreadRef;
  try {
    thread = parseThreadKey(conversationId.slice(CONVERSATION_PREFIX.length));
  } catch {
    return null;
  }
  const base = { id, conversationId, thread };
  if (actionId === "follow") return { ...base, kind: "follow" };
  const text = reply.text?.trim() ?? "";
  return actionId === "talk" && text !== "" ? { ...base, kind: "talk", text } : null;
}

export type WatchTalkProgress =
  | { readonly state: "working" | "failed" | "stopped" }
  | { readonly state: "done"; readonly reply: string };

/** How the turn that took the message is going, and the agent's last words once it is done. */
export function watchTalkProgress(
  projection: Pick<OrchestrationV2ThreadProjection, "messages" | "runs"> | null,
  messageId: string,
): WatchTalkProgress {
  if (projection === null) return { state: "working" };
  const own = projection.runs.find((run) => run.userMessageId === messageId);
  const joinedId = projection.messages.find((message) => message.id === messageId)?.runId;
  // A message that steers a running turn has no run, or a cancelled one that never started.
  const run =
    own !== undefined && (own.status !== "cancelled" || own.startedAt !== null)
      ? own
      : (projection.runs.find((candidate) => candidate.id === joinedId) ?? own);
  switch (run?.status) {
    case "completed": {
      const reply = projection.messages.findLast(
        (message) =>
          message.runId === run.id && message.role === "assistant" && message.text.trim() !== "",
      );
      return { state: "done", reply: reply?.text ?? "" };
    }
    case "failed":
      return { state: "failed" };
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return { state: "stopped" };
    default:
      return { state: "working" };
  }
}

/** The start of a reply as words: no code blocks, markdown or addresses, cut at a sentence. */
function spokenReply(markdown: string) {
  const [first, ...rest] = splitReadAloudSpans(readAloudText(markdown, true), WATCH_MAX_REPLY);
  return { text: first?.text ?? "", more: rest.length > 0 };
}

export function encodeWatchTalk(input: {
  readonly request: Pick<WatchTalkRequest, "id" | "conversationId">;
  /** Set while the phone holds the message because its environment is out of reach. */
  readonly queuedText: string | null;
  /** Why the message could not be sent. */
  readonly error: string | null;
  readonly progress: WatchTalkProgress;
  /** What the conversation asks in Needs you, as the snapshot lists it. */
  readonly item: WatchItem | null;
  readonly resolve: M;
}): WatchTalk {
  const { progress, item, resolve } = input;
  const base = {
    id: input.request.id,
    conversationId: input.request.conversationId,
    more: false,
    itemId: null,
  };
  if (input.error !== null) {
    return { ...base, state: "failed", text: clipWatchText(input.error, WATCH_MAX_REPLY) };
  }
  if (input.queuedText !== null) return { ...base, state: "queued", text: input.queuedText };
  if (progress.state === "done") {
    const { text, more } = spokenReply(progress.reply);
    // A reply of only code has nothing to say, but is there to read.
    return text === ""
      ? {
          ...base,
          state: "done",
          text: resolve(THREAD_STATUS_TEXT.done),
          more: progress.reply !== "",
        }
      : { ...base, state: "done", text, more };
  }
  if (progress.state !== "working") {
    return { ...base, state: "failed", text: resolve(THREAD_STATUS_TEXT[progress.state]) };
  }
  if (item !== null) {
    // An approval's text is a command: worth reading on the row, not aloud.
    const text = item.kind === "approval" ? resolve(THREAD_STATUS_TEXT.approval) : item.text;
    return { ...base, state: "waiting", text, itemId: item.id };
  }
  return { ...base, state: "working", text: resolve(THREAD_STATUS_TEXT.working) };
}
