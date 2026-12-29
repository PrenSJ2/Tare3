import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { PUSH_HOOKS_APPROVAL_QUESTION } from "@t3tools/client-runtime/state/thread-requests";
import {
  needsYouDecisionKindLabel,
  type NeedsYouEntry,
} from "@t3tools/client-runtime/state/needs-you";
import {
  EMPTY_WATCH_REPLY_LEDGER,
  createWatchReplyRunner,
  encodeWatchSnapshot,
  serializeWatchSnapshot,
  type WatchSnapshot,
  type WatchSnapshotLabels,
} from "@t3tools/client-runtime/state/watch-needs-you";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import { onWatchReply, pushWatchSnapshot, watchLinkStore } from "../../native/watchConnectivity";
import { needsYou } from "../../state/needsYou";
import { useEnvironmentsWithScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

/**
 * Keeps the Apple Watch app's Needs you in step with the phone's, and answers from the watch
 * through the same commands as the phone's own buttons. Mounted with the tabs; does nothing
 * until a paired watch has the app.
 */
export function WatchNeedsYouBridge() {
  const link = useSyncExternalStore(watchLinkStore.subscribe, watchLinkStore.getSnapshot);
  // Loading each waiting conversation's question costs traffic; only pay it for a watch.
  return link.paired && link.installed ? <WatchNeedsYouPublisher /> : null;
}

function WatchNeedsYouPublisher() {
  const gt = useGT();
  const m = useMessages();
  const registry = use(RegistryContext);
  const entries = useAtomValue(needsYou.entriesAtom);
  const decisions = useAtomValue(needsYou.decisionsAtom);
  const permitted = useEnvironmentsWithScope(
    entries.map((entry) => ({ environmentId: entry.thread.environmentId })),
    AuthOrchestrationOperateScope,
  );
  const respondToApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const [ledger, setLedger] = useState(EMPTY_WATCH_REPLY_LEDGER);
  // Read when a reply arrives, so the listener need not restart each time the list changes.
  const mayRespond = useEffectEvent((entry: NeedsYouEntry) =>
    permitted.has(entry.thread.environmentId),
  );

  const labels: WatchSnapshotLabels = {
    allowOnce: gt`Allow once`,
    decline: gt({ context: "verb, rejects the approval request" })`Decline`,
    reply: gt({ context: "verb, answers a question" })`Reply`,
    waiting: gt`Waiting on you. Open the conversation on your phone to see what it needs.`,
    askingSomething: gt`The agent is asking you something.`,
    agentStopped: gt`The agent stopped before you answered. Open the conversation to carry on.`,
    openOnPhone: gt`Open the conversation on your phone to answer.`,
    cannotRespond: gt`This phone cannot answer in that environment.`,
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends to the watch, an outside system, when what it shows changes
  useEffect(() => {
    const current = JSON.parse(shown) as WatchSnapshot;
    pushWatchSnapshot(serializeWatchSnapshot(current, new Date().toISOString()), current.count);
  }, [shown]);

  const answerFailed = gt`That answer did not reach the conversation.`;
  const decisionFailed = gt`That did not go through.`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the watch, an outside system, for answers
  useEffect(
    () =>
      onWatchReply(
        createWatchReplyRunner({
          // Resolved against Needs you now: the row may have been answered since the watch saw it.
          read: () => ({
            entries: registry.get(needsYou.entriesAtom),
            decisions: registry.get(needsYou.decisionsAtom),
            canRespond: mayRespond,
          }),
          respondToApproval: (entry, decision) =>
            respondToApproval({
              environmentId: entry.thread.environmentId,
              input: {
                threadId: entry.thread.threadId,
                requestId: entry.approval.requestId,
                decision,
              },
            }),
          respondToUserInput: (entry, answers) =>
            respondToUserInput({
              environmentId: entry.thread.environmentId,
              input: {
                threadId: entry.thread.threadId,
                requestId: entry.request.requestId,
                answers,
              },
            }),
          answerFailed,
          decisionFailed,
          update: setLedger,
        }),
      ),
    [registry, respondToApproval, respondToUserInput, answerFailed, decisionFailed],
  );

  return null;
}
