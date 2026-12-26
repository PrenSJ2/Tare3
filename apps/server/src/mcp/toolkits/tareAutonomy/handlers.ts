import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { type TareLibraryError } from "@t3tools/contracts/tareLibrary";
import * as Effect from "effect/Effect";

import * as TareAutonomy from "../../../tare/TareAutonomy.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { TareAutonomyToolkit } from "./tools.ts";

const DECISIONS_SHOWN = 5;

const refused = (error: TareLibraryError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "invalid" ? "invalid_request" : "orchestration_error",
    message: error.message,
  });

const callerThread = McpInvocationContext.McpInvocationContext.pipe(
  Effect.flatMap((scope) => McpInvocationContext.requireThreadScope(scope, "tare's autonomy")),
  Effect.map((scope) => scope.thread.threadId),
);

export const layer = McpToolAccess.toLayer(TareAutonomyToolkit, {
  tare_autonomy_status: McpToolAccess.readsAsCaller(({ decisions: shown }) =>
    Effect.gen(function* () {
      const autonomy = yield* TareAutonomy.TareAutonomy;
      const threadId = yield* callerThread;
      const state = yield* autonomy.read(threadId);
      const { carriedOn, limit, decisions } = yield* autonomy.decisions({
        threadId,
        limit: shown ?? DECISIONS_SHOWN,
      });
      return {
        level: state.thread?.level ?? state.dial,
        carriedOn,
        limit,
        decisions: decisions.map(({ at, event, why }) => ({ at, event, why })),
      };
    }).pipe(Effect.catchTags({ TareLibraryError: (error) => Effect.fail(refused(error)) })),
  ),
  // The dial changes how far every conversation of the project runs on, so a linked caller may not.
  tare_autonomy_set: McpToolAccess.writes(
    ({ level }) =>
      Effect.gen(function* () {
        const autonomy = yield* TareAutonomy.TareAutonomy;
        const state = yield* autonomy.lower({ threadId: yield* callerThread, level });
        // What this thread is carried on at now, which is not the dial when it has its own level.
        return { level: state.thread?.level ?? state.dial };
      }).pipe(Effect.catchTags({ TareLibraryError: (error) => Effect.fail(refused(error)) })),
    { linkedCallers: { refused: "change tare's autonomy" } },
  ),
});
