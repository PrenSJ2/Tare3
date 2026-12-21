import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { PUSH_HOOKS_APPROVAL_QUESTION } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useState, useSyncExternalStore } from "react";

import { onWatchReply, pushWatchSnapshot, watchLinkStore } from "../../native/watchConnectivity";
import { needsYou } from "../../state/needsYou";
import { useEnvironmentsWithScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  decodeWatchReply,
  encodeWatchSnapshot,
  resolveWatchReply,
  serializeWatchSnapshot,
  type WatchSnapshot,
  type WatchSnapshotLabels,
} from "./watchSnapshot";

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

function failureText(result: AtomCommandResult<unknown, unknown>, fallback: string) {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return null;
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : fallback;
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
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map());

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
    memory: gt({ context: "kind of decision, a fact proposed for memory" })`Memory`,
    skillDraft: gt({ context: "kind of decision, a drafted skill" })`Skill draft`,
  };
  const snapshot = encodeWatchSnapshot({
    entries,
    decisions,
    labels,
    canRespond: (entry) => permitted.has(entry.thread.environmentId),
    failures,
  });
  // Rows are rebuilt each render; only a change in what the watch shows is worth sending.
  const shown = JSON.stringify(snapshot);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends to the watch, an outside system, when what it shows changes
  useEffect(() => {
    const current = JSON.parse(shown) as WatchSnapshot;
    pushWatchSnapshot(serializeWatchSnapshot(current, new Date()), current.count);
  }, [shown]);

  const answerFailed = gt`That answer did not reach the conversation.`;
  const decisionFailed = gt`That did not go through.`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the watch, an outside system, for answers
  useEffect(() => {
    const settle = (itemId: string, error: string | null) =>
      setFailures((current) => {
        if (error === null && !current.has(itemId)) return current;
        const next = new Map(current);
        if (error === null) next.delete(itemId);
        else next.set(itemId, error);
        return next;
      });
    return onWatchReply((raw) => {
      const reply = decodeWatchReply(raw);
      if (reply === null) return;
      // Resolved against Needs you now: the row may have been answered since the watch saw it.
      const command = resolveWatchReply(reply, {
        entries: registry.get(needsYou.entriesAtom),
        decisions: registry.get(needsYou.decisionsAtom),
      });
      if (command === null) return;
      if (command.kind === "decision") {
        command.action.run().then(
          () => settle(reply.itemId, null),
          (cause: unknown) =>
            settle(reply.itemId, cause instanceof Error ? cause.message : decisionFailed),
        );
        return;
      }
      const run =
        command.kind === "approval"
          ? respondToApproval({
              environmentId: command.entry.thread.environmentId,
              input: {
                threadId: command.entry.thread.threadId,
                requestId: command.entry.approval.requestId,
                decision: command.decision,
              },
            })
          : respondToUserInput({
              environmentId: command.entry.thread.environmentId,
              input: {
                threadId: command.entry.thread.threadId,
                requestId: command.entry.request.requestId,
                answers: command.answers,
              },
            });
      void run.then((result) => settle(reply.itemId, failureText(result, answerFailed)));
    });
  }, [registry, respondToApproval, respondToUserInput, answerFailed, decisionFailed]);

  return null;
}
