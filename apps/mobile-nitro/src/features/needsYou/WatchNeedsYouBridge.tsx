import { useAtomValue } from "@effect/atom-react";
import { needsYouDecisionKindLabel } from "@t3tools/client-runtime/state/needs-you";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { PUSH_HOOKS_APPROVAL_QUESTION } from "@t3tools/client-runtime/state/thread-requests";
import {
  EMPTY_WATCH_REPLY_LEDGER,
  createWatchReplyRunner,
  encodeWatchSnapshot,
  serializeWatchSnapshot,
  type WatchSnapshot,
  type WatchSnapshotLabels,
} from "@t3tools/client-runtime/state/watch-needs-you";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { useEffect, useState, useSyncExternalStore } from "react";

import { useMessages } from "../../i18n/messages.ts";
import {
  onWatchReply,
  pushWatchSnapshot,
  watchLinkStore,
} from "../../platform/watchConnectivity.ts";
import { needsYou } from "../../state/needsYou.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentSession, readEnvironmentScope, sessionHasScope } from "../../state/server.ts";
import { threadEnvironment } from "../../state/threads.ts";

/** The environments of waiting conversations this phone may answer in. */
const permittedEnvironmentsAtom = Atom.make((get) => {
  const permitted = new Set<EnvironmentId>();
  for (const { thread } of get(needsYou.entriesAtom)) {
    const session = get(environmentSession.sessionStateAtom(thread.environmentId));
    if (sessionHasScope(session, AuthOrchestrationOperateScope)) {
      permitted.add(thread.environmentId);
    }
  }
  return permitted;
});

/**
 * Keeps the Apple Watch app's Needs you in step with the phone's, and answers from the watch
 * through the same commands as the phone's own buttons. Does nothing until a paired watch has
 * the app.
 */
export function WatchNeedsYouBridge() {
  const link = useSyncExternalStore(watchLinkStore.subscribe, watchLinkStore.getSnapshot);
  // Loading each waiting conversation's question costs traffic; only pay it for a watch.
  return link.paired && link.installed ? <WatchNeedsYouPublisher /> : null;
}

function WatchNeedsYouPublisher() {
  const m = useMessages();
  const entries = useAtomValue(needsYou.entriesAtom);
  const decisions = useAtomValue(needsYou.decisionsAtom);
  const permitted = useAtomValue(permittedEnvironmentsAtom);
  const [ledger, setLedger] = useState(EMPTY_WATCH_REPLY_LEDGER);

  const labels: WatchSnapshotLabels = {
    allowOnce: m(msg("Allow once")),
    decline: m(msg({ context: "verb, rejects the approval request" })`Decline`),
    reply: m(msg({ context: "verb, answers a question" })`Reply`),
    waiting: m(msg("Waiting on you. Open the conversation on your phone to see what it needs.")),
    askingSomething: m(msg("The agent is asking you something.")),
    agentStopped: m(
      msg("The agent stopped before you answered. Open the conversation to carry on."),
    ),
    openOnPhone: m(msg("Open the conversation on your phone to answer.")),
    cannotRespond: m(msg("This phone cannot answer in that environment.")),
    pushHooksQuestion: m(PUSH_HOOKS_APPROVAL_QUESTION),
    decisionKind: (kind) => needsYouDecisionKindLabel(kind, m),
  };
  const snapshot = encodeWatchSnapshot({
    entries,
    decisions,
    labels,
    canRespond: (entry) => permitted.has(entry.thread.environmentId),
    ...ledger,
  });
  // Rows are rebuilt each render; only a change in what the watch shows is worth sending.
  const shown = JSON.stringify(snapshot);

  // Sends to the watch, an outside system, when what it shows changes.
  useEffect(() => {
    const current = JSON.parse(shown) as WatchSnapshot;
    pushWatchSnapshot(serializeWatchSnapshot(current, new Date().toISOString()), current.count);
  }, [shown]);

  const answerFailed = m(msg("That answer did not reach the conversation."));
  const decisionFailed = m(msg("That did not go through."));
  useEffect(
    () =>
      onWatchReply(
        createWatchReplyRunner({
          // Resolved against Needs you now: the row may have been answered since the watch saw it.
          read: () => ({
            entries: appAtomRegistry.get(needsYou.entriesAtom),
            decisions: appAtomRegistry.get(needsYou.decisionsAtom),
            canRespond: (entry) =>
              readEnvironmentScope(entry.thread.environmentId, AuthOrchestrationOperateScope),
          }),
          respondToApproval: (entry, decision) =>
            runAtomCommand(
              appAtomRegistry,
              threadEnvironment.respondToApproval,
              {
                environmentId: entry.thread.environmentId,
                input: {
                  threadId: entry.thread.threadId,
                  requestId: entry.approval.requestId,
                  decision,
                },
              },
              { reportFailure: false },
            ),
          respondToUserInput: (entry, answers) =>
            runAtomCommand(
              appAtomRegistry,
              threadEnvironment.respondToUserInput,
              {
                environmentId: entry.thread.environmentId,
                input: {
                  threadId: entry.thread.threadId,
                  requestId: entry.request.requestId,
                  answers,
                },
              },
              { reportFailure: false },
            ),
          answerFailed,
          decisionFailed,
          update: setLedger,
        }),
      ),
    [answerFailed, decisionFailed],
  );

  return null;
}
