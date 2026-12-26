import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { type TareLibraryError } from "@t3tools/contracts/tareLibrary";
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
      return { ...status, waiting: { lessons: lessons.length, skillDrafts: drafts.length } };
    }),
  ),
  tare_learn_now: McpToolAccess.writesEnvironment(() =>
    Effect.gen(function* () {
      const learner = yield* TareLearner.TareLearner;
      return yield* learner.runNow.pipe(Effect.mapError(failure));
    }),
  ),
});
