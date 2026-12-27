import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { PUSH_HOOKS_APPROVAL_QUESTION } from "@t3tools/client-runtime/state/thread-requests";
import {
  needsYouDecisionKindLabel,
  type NeedsYouEntry,
} from "@t3tools/client-runtime/state/needs-you";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  EMPTY_WATCH_REPLY_LEDGER,
  createWatchReplyRunner,
  encodeWatchSnapshot,
  serializeWatchSnapshot,
  type WatchSnapshot,
  type WatchSnapshotLabels,
} from "@t3tools/client-runtime/state/watch-needs-you";
import {
  decodeWatchTalk,
  encodeWatchTalk,
  selectWatchConversations,
  type WatchTalkRequest,
} from "@t3tools/client-runtime/state/watch-talk";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import * as Atom from "effect/reactivity/Atom";
import { msg, useGT, useMessages } from "gt-react-native";
import { use, useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";

import { onWatchReply, pushWatchSnapshot, watchLinkStore } from "../../native/watchConnectivity";
import { needsYou } from "../../state/needsYou";
import { useEnvironmentsWithScope } from "../../state/session";
import { environmentProjects } from "../../state/projects";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { sendWatchTalk, watchTalkDeliveryAtom, type WatchTalkDelivery } from "./watchTalkDelivery";

const NO_TALK: Atom.Atom<WatchTalkDelivery | null> = Atom.make(null);

/**
 * Keeps the Apple Watch app's Needs you and conversations in step with the phone's, answers from
 * the watch through the same commands as the phone's own buttons, and sends what is said to a
 * conversation. Mounted with the tabs; does nothing until a paired watch has the app.
 */
export function WatchNeedsYouBridge() {
  const link = useSyncExternalStore(watchLinkStore.subscribe, watchLinkStore.getSnapshot);
  // Loading each waiting conversation's question costs traffic; only pay it for a watch.
  return link.paired && link.installed ? <WatchNeedsYouPublisher /> : null;
}

function pushShown(shown: string) {
  const snapshot = JSON.parse(shown) as WatchSnapshot;
  pushWatchSnapshot(serializeWatchSnapshot(snapshot, new Date().toISOString()), snapshot.count);
}

function WatchNeedsYouPublisher() {
  const gt = useGT();
  const m = useMessages();
  const registry = use(RegistryContext);
  const entries = useAtomValue(needsYou.entriesAtom);
  const decisions = useAtomValue(needsYou.decisionsAtom);
  const threads = useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const permitted = useEnvironmentsWithScope(
    [...entries.map((entry) => entry.thread), ...threads],
    AuthOrchestrationOperateScope,
  );
  const respondToApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const respondToUserInput = useAtomCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const [ledger, setLedger] = useState(EMPTY_WATCH_REPLY_LEDGER);
  /** The last spoken message; the watch shows one at a time. */
  const [talk, setTalk] = useState<WatchTalkRequest | null>(null);
  const talkDelivery = useAtomValue(
    useMemo(() => (talk === null ? NO_TALK : watchTalkDeliveryAtom(talk)), [talk]),
  );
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
    conversations: selectWatchConversations({
      threads,
      projectTitle: (ref) =>
        projects.find(
          (project) => project.environmentId === ref.environmentId && project.id === ref.projectId,
        )?.title ?? null,
      canSend: (thread) => permitted.has(thread.environmentId),
      resolve: m,
    }),
  });
  const asked =
    talk === null
      ? []
      : entries.filter((entry) => threadKey(entry.thread) === threadKey(talk.thread));
  const talkState =
    talk === null || talkDelivery === null
      ? {}
      : {
          talk: encodeWatchTalk({
            request: talk,
            queuedText: talkDelivery.queued
              ? m(msg("Sends when its environment reconnects."))
              : null,
            error: talkDelivery.gone
              ? m(msg("The message could not be sent."))
              : talkDelivery.error,
            progress: talkDelivery.progress,
            item:
              snapshot.items.find((item) => asked.some((entry) => entry.key === item.id)) ?? null,
            resolve: m,
          }),
        };
  // Rows are rebuilt each render; only a change in what the watch shows is worth sending.
  const shown = JSON.stringify({ ...snapshot, ...talkState });

  const resend = useEffectEvent(() => pushShown(shown));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends to the watch, an outside system, when what it shows changes
  useEffect(() => pushShown(shown), [shown]);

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
          onSpoken: (reply) => {
            const spoken = decodeWatchTalk(reply);
            if (spoken === null) return false;
            // A repeat may trail a newer message, which stays the one shown.
            if (spoken.kind === "talk" && !sendWatchTalk(spoken)) return true;
            setTalk((current) => (current?.id === spoken.id ? current : spoken));
            // The watch asks when it may have missed the last snapshot.
            if (spoken.kind === "follow") resend();
            return true;
          },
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
