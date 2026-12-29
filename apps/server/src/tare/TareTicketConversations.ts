/**
 * A project's conversations as the orchestrator's brief reads them to tell which tickets in
 * progress have stalled and which conversations look ready to settle. Its own service so tare's
 * contributors build without the projections.
 */
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  isListedThreadLineage,
  isLiveSubagentShell,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { isTareOrchestratorThread } from "@t3tools/contracts/tareLibrary";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import {
  legacyThreadPullRequestKey,
  threadPullRequestKeysEqual,
} from "../sourceControl/threadPullRequests.ts";

export interface TareTicketConversation {
  readonly id: string;
  readonly title: string;
  /** The keys of the project's local tickets it is linked to. */
  readonly localTickets: ReadonlyArray<string>;
  /** At work, or waiting on the developer. */
  readonly active: boolean;
  readonly settled: boolean;
  /** Finished, with nothing left that would keep it open; whether to settle it is for an agent. */
  readonly readyToSettle: boolean;
  readonly updatedAtMs: number;
}

/** A project's conversations that are not archived. Unreadable ones are none: the brief goes out. */
export class TareTicketConversations extends Context.Service<
  TareTicketConversations,
  (projectId: string) => Effect.Effect<ReadonlyArray<TareTicketConversation>>
>()("t3/tare/TareTicketConversations") {}

// A run in one of these is at work, or about to be.
const LIVE_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/** A pull request whose state is not known counts as open. */
function mayHaveOpenPullRequest(thread: OrchestrationV2ThreadShell): boolean {
  const links = visibleThreadPullRequests(thread.pullRequests ?? []);
  return (
    links.some((link) => link.snapshot === null || link.snapshot.state === "open") ||
    [thread.linkedPullRequest, thread.branchPullRequest].some((pullRequest) => {
      if (pullRequest == null) return false;
      const key = legacyThreadPullRequestKey(pullRequest);
      return !links.some((link) => threadPullRequestKeysEqual(link, key));
    })
  );
}

/** A message the latest run ended before: its own run has not started yet. */
function hasUnansweredMessage(thread: OrchestrationV2ThreadShell): boolean {
  const { latestUserMessageAt: sentAt, latestRunCompletedAt: endedAt } = thread;
  return sentAt !== null && endedAt != null && DateTime.isGreaterThan(sentAt, endedAt);
}

/** `threads` is the rest of the project: a subagent at work keeps its parent open. */
function isReadyToSettle(
  thread: OrchestrationV2ThreadShell,
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  nowMs: number,
): boolean {
  return (
    thread.status === "completed" &&
    !hasUnansweredMessage(thread) &&
    // "active" is a conversation someone reopened by hand and has not written to since.
    thread.settledOverride === null &&
    thread.pinnedAt == null &&
    thread.autoSettleDisabledAt == null &&
    isListedThreadLineage(thread.lineage) &&
    thread.delegatedFrom == null &&
    !isTareOrchestratorThread(thread) &&
    thread.activeRunId === null &&
    !isLiveSubagentShell(thread) &&
    (thread.runningSubagentCount ?? 0) === 0 &&
    (thread.pendingGuestMessageCount ?? 0) === 0 &&
    !thread.hasActionableProposedPlan &&
    !ProjectionStore.isSnoozed(thread, nowMs) &&
    !mayHaveOpenPullRequest(thread) &&
    !threads.some(
      (child) => child.lineage.parentThreadId === thread.id && isLiveSubagentShell(child),
    )
  );
}

export const layer = Layer.effect(
  TareTicketConversations,
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    return Effect.fn("TareTicketConversations.read")(function* (projectId) {
      const now = yield* Clock.currentTimeMillis;
      return yield* projections
        .getShellSnapshot({ location: "active", projectId: ProjectId.make(projectId) })
        .pipe(
          Effect.map(({ threads }) =>
            threads.map((thread) => ({
              id: thread.id,
              title: thread.title,
              localTickets: (thread.issues ?? [])
                .filter((issue) => issue.tracker === "local" && issue.projectId === projectId)
                .map((issue) => issue.key),
              active:
                thread.activeRunId !== null ||
                LIVE_STATUSES.has(thread.status) ||
                thread.pendingRuntimeRequest !== null ||
                (thread.pendingGuestMessageCount ?? 0) > 0,
              settled: thread.settledOverride === "settled",
              readyToSettle: isReadyToSettle(thread, threads, now),
              updatedAtMs: DateTime.toEpochMillis(thread.updatedAt),
            })),
          ),
          Effect.orElseSucceed(() => []),
        );
    });
  }),
);
