/**
 * A project's conversations as the orchestrator's brief reads them to tell which tickets in
 * progress have stalled. Its own service so tare's contributors build without the projections.
 */
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";

export interface TareTicketConversation {
  /** The keys of the project's local tickets it is linked to. */
  readonly localTickets: ReadonlyArray<string>;
  /** At work, or waiting on the developer. */
  readonly active: boolean;
  readonly settled: boolean;
  readonly updatedAtMs: number;
}

/** A project's conversations that are not archived. Unreadable ones are none: the brief goes out. */
export class TareTicketConversations extends Context.Service<
  TareTicketConversations,
  (projectId: string) => Effect.Effect<ReadonlyArray<TareTicketConversation>>
>()("t3/tare/TareTicketConversations") {}

// A run in one of these is at work, or about to be.
const LIVE_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

export const layer = Layer.effect(
  TareTicketConversations,
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    return (projectId) =>
      projections
        .getShellSnapshot({ location: "active", projectId: ProjectId.make(projectId) })
        .pipe(
          Effect.map(({ threads }) =>
            threads.map((thread) => ({
              localTickets: (thread.issues ?? [])
                .filter((issue) => issue.tracker === "local" && issue.projectId === projectId)
                .map((issue) => issue.key),
              active:
                thread.activeRunId !== null ||
                LIVE_STATUSES.has(thread.status) ||
                thread.pendingRuntimeRequest !== null ||
                (thread.pendingGuestMessageCount ?? 0) > 0,
              settled: thread.settledOverride === "settled",
              updatedAtMs: DateTime.toEpochMillis(thread.updatedAt),
            })),
          ),
          Effect.orElseSucceed(() => []),
        );
  }),
);
