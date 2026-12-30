import {
  watchTalkProgress,
  type WatchTalkProgress,
  type WatchTalkRequest,
} from "@t3tools/client-runtime/state/watch-talk";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { getMessages, msg } from "gt-react-native";

import { DEFAULT_FOLLOW_UP_BEHAVIOR } from "../../lib/followUpBehavior";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import {
  setThreadComposerError,
  threadComposerErrorsAtom,
} from "../../state/thread-composer-error";
import { enqueueThreadOutboxMessage, threadOutboxManager } from "../../state/thread-outbox";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";
import { watchTalkMessage, type SpokenMessage } from "./watchTalkMessage";

// Outlives the bridge, which unmounts whenever the watch link drops.
const sentIds = new Set<string>();

/**
 * Sends what was said through the outbox, once per id: the watch may deliver a message twice, and
 * after a relaunch the server answers the repeated command id from its receipt. False for a
 * repeat.
 */
export function sendWatchTalk(message: SpokenMessage): boolean {
  if (sentIds.has(message.id)) return false;
  sentIds.add(message.id);
  void enqueueWatchTalk(message);
  return true;
}

async function enqueueWatchTalk(spoken: SpokenMessage): Promise<void> {
  const { id, thread } = spoken;
  const shell = appAtomRegistry.get(environmentThreadShells.threadShellAtom(thread));
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  try {
    await enqueueThreadOutboxMessage(
      watchTalkMessage(spoken, {
        awaitsUser: shell?.hasPendingApprovals === true || shell?.hasPendingUserInput === true,
        followUpBehavior:
          (AsyncResult.isSuccess(preferences) ? preferences.value.followUpBehavior : undefined) ??
          DEFAULT_FOLLOW_UP_BEHAVIOR,
        createdAt: new Date().toISOString(),
      }),
    );
  } catch {
    const m = await getMessages();
    setThreadComposerError(
      scopedThreadKey(thread.environmentId, thread.threadId),
      m(msg("The message could not be sent.")),
      id,
    );
  }
}

export interface WatchTalkDelivery {
  /** The phone holds the message until its environment is back. */
  readonly queued: boolean;
  readonly error: string | null;
  /** The conversation is gone. */
  readonly gone: boolean;
  readonly progress: WatchTalkProgress;
}

/**
 * Where a spoken message stands. Loads the conversation it went to, and only until its turn ends.
 */
export function watchTalkDeliveryAtom({
  id,
  thread,
}: WatchTalkRequest): Atom.Atom<WatchTalkDelivery> {
  const key = scopedThreadKey(thread.environmentId, thread.threadId);
  let settled: WatchTalkDelivery | null = null;
  return Atom.make((get): WatchTalkDelivery => {
    if (settled !== null) return settled;
    const composerError = get(threadComposerErrorsAtom)[key];
    const error = composerError?.messageId === id ? composerError.message : null;
    const held =
      get(threadOutboxManager.queuedMessagesByThreadKeyAtom)[key]?.some(
        (message) => message.messageId === id,
      ) ?? false;
    const connected =
      get(environmentPresentations.connectionPhaseAtom(thread.environmentId)) === "connected";
    const progress = watchTalkProgress(
      get(environmentThreadDetails.threadAtom(thread))?.projection ?? null,
      id,
    );
    const delivery = {
      queued: held && !connected,
      error,
      gone: !held && get(environmentThreadDetails.statusAtom(thread)) === "deleted",
      progress,
    };
    if (error !== null || delivery.gone || progress.state !== "working") settled = delivery;
    return delivery;
  }).pipe(Atom.withEquality(Equal.equals), Atom.withLabel("mobile:watch-talk"));
}
