import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { type TareLibraryError, tareSeenTooFew } from "@t3tools/contracts/tareLibrary";
import * as Effect from "effect/Effect";

import * as TareLearner from "../../../tare/TareLearner.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { TareLearningToolkit } from "./tools.ts";

const failure = (error: TareLibraryError) =>
  error.reason === "io"
    ? unavailable()
    : new OrchestratorMcpFailure({ code: "invalid_request", message: error.detail });

export const layer = McpToolAccess.toLayer(TareLearningToolkit, {
  tare_learning_status: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const learner = yield* TareLearner.TareLearner;
      const status = yield* learner.status;
      const { lessons } = yield* learner.lessons("proposed").pipe(Effect.mapError(failure));
      const { drafts } = yield* learner.drafts.pipe(Effect.mapError(failure));
      // One still short of its sightings asks nothing of the developer yet.
      const waiting = (items: ReadonlyArray<{ readonly sightings?: number }>) =>
        items.filter((item) => !tareSeenTooFew(item.sightings)).length;
      return { ...status, waiting: { lessons: waiting(lessons), skillDrafts: waiting(drafts) } };
    }),
  ),
  tare_learn_now: McpToolAccess.writesEnvironment(() =>
    Effect.gen(function* () {
      const learner = yield* TareLearner.TareLearner;
      return yield* learner.runNow.pipe(Effect.mapError(failure));
    }),
  ),
});
