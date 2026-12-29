import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { type TareLibraryError } from "@t3tools/contracts/tareLibrary";
import { approachLine } from "@t3tools/tare-supervisor/approach";
import * as Effect from "effect/Effect";

import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as TareOrchestrator from "../../../tare/TareOrchestrator.ts";
import * as TareOutsideSessions from "../../../tare/TareOutsideSessions.ts";
import * as TareRouter from "../../../tare/TareRouter.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { TareOrchestratorToolkit } from "./tools.ts";

const KNOWLEDGE_SHOWN = 3;
const KNOWLEDGE_CAP = 400;
/** Longer than any path: the target is quoted in the answer and in the route log. */
const TARGET_MAX = 1024;

const failure = (error: TareLibraryError) =>
  error.reason === "io"
    ? unavailable()
    : new OrchestratorMcpFailure({ code: "invalid_request", message: error.detail });

export const layer = McpToolAccess.toLayer(TareOrchestratorToolkit, {
  tare_route: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const router = yield* TareRouter.TareRouter;
      if ((input.target?.length ?? 0) > TARGET_MAX) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "`target` is a project's name or its folder's path.",
        });
      }
      const route = yield* router
        .route({ prompt: input.prompt, target: input.target })
        .pipe(Effect.mapError(failure));
      const line = approachLine(route.approach);
      return {
        kind: route.kind,
        ...(route.project === null ? {} : { project: route.project }),
        ...(route.path === null ? {} : { path: route.path }),
        ...(route.projectId === null ? {} : { projectId: route.projectId }),
        reason: route.reason,
        ...(route.candidates.length === 0
          ? {}
          : {
              candidates: route.candidates.map((candidate, index) => {
                const projectId = route.candidateProjectIds[index] ?? null;
                return {
                  project: candidate.name,
                  path: candidate.path,
                  why: candidate.why,
                  ...(projectId === null ? {} : { projectId }),
                };
              }),
            }),
        ...(route.approach === "" ? {} : { approach: route.approach }),
        ...(line === "" ? {} : { approachLine: line }),
        ...(route.knowledge.length === 0
          ? {}
          : {
              knowledge: route.knowledge
                .slice(0, KNOWLEDGE_SHOWN)
                .map(({ name, text }) => ({ name, text: text.slice(0, KNOWLEDGE_CAP) })),
            }),
      };
    }),
  ),
  tare_note: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const orchestrator = yield* TareOrchestrator.TareOrchestrator;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const shell =
        scope.thread === undefined
          ? null
          : yield* (yield* Orchestrator.OrchestratorV2)
              .getThreadShell(scope.thread.threadId)
              .pipe(Effect.orElseSucceed(() => null));
      const { tag } = yield* orchestrator
        .note({ text: input.text, tag: input.project, projectId: shell?.projectId })
        .pipe(Effect.mapError(failure));
      return { project: tag };
    }),
  ),
  tare_outside_sessions: McpToolAccess.reads(() =>
    Effect.flatMap(TareOutsideSessions.TareOutsideSessions, (sessions) => sessions.list),
  ),
});
