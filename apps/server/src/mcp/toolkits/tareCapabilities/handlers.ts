import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { TARE_CAPABILITY_LOOKUP_TOOL } from "@t3tools/contracts/tare/capabilities";
import { type TareLibraryError } from "@t3tools/contracts/tareLibrary";
import * as Effect from "effect/Effect";

import { threadWorkspaceRoot } from "../../../project/threadWorkspaceRoot.ts";
import * as TareCapabilities from "../../../tare/TareCapabilities.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { TareCapabilitiesToolkit } from "./tools.ts";

const toFailure = (error: TareLibraryError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "io" ? "orchestration_error" : "invalid_request",
    message: error.detail,
  });

/** The project a search or a restore is recorded against: the calling thread's folder. */
const callerCwd = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  return scope.thread === undefined ? undefined : yield* threadWorkspaceRoot(scope.thread.threadId);
});

const handlers = {
  tare_capability_lookup: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const capabilities = yield* TareCapabilities.TareCapabilities;
      const { matches } = yield* capabilities
        .lookup({ query: input.query, limit: input.limit ?? 5, cwd: yield* callerCwd })
        .pipe(Effect.mapError(toFailure));
      return {
        matches: matches.map(({ score: _, chains, ...match }) => ({
          ...match,
          ...(chains.length > 0 ? { related: chains } : {}),
        })),
        ...(matches.length === 0
          ? { message: "No skill or subagent fits. Try other words for the same need." }
          : {}),
      };
    }),
  ),
  tare_capability_activate: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const capabilities = yield* TareCapabilities.TareCapabilities;
      const restored = capabilities.restore({
        name: input.name,
        cwd: yield* callerCwd,
        plugins: false,
      });
      const change = yield* restored.pipe(
        Effect.mapError((error) =>
          error.reason === "not-found"
            ? new OrchestratorMcpFailure({
                code: "invalid_request",
                message: `${error.detail}. Find its id with ${TARE_CAPABILITY_LOOKUP_TOOL}.`,
              })
            : toFailure(error),
        ),
      );
      return {
        id: change.id,
        changed: change.changed,
        ...(change.path === null ? {} : { path: change.path }),
        message:
          change.path === null
            ? change.message
            : `${change.message}. Your skill list may not show it until a new session: read ${change.path} and follow it now.`,
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof TareCapabilitiesToolkit.tools>;

export const layer = McpToolAccess.toLayer(TareCapabilitiesToolkit, handlers);
