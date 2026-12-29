/**
 * What tare adds to a conversation Tare3 runs. The Claude adapter reads `forQuery` when it opens a
 * process, so a change there reaches the next process and never restarts a running one;
 * `turnContext` and `preToolUse` are asked each time and fan out to `TareContributors`.
 */
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { isTareOrchestratorThread } from "@t3tools/contracts/tareLibrary";
import { isDelegatedTaskThread } from "@t3tools/provider-core/server/IdAllocator";
import { projectRole } from "@t3tools/tare-library/orchestratorBrief";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { MCP_APP_MODEL_CONTEXT_MAX_BYTES } from "../mcpApps/McpAppModelContext.ts";
import * as TareContributors from "./TareContributors.ts";
import type {
  TareContextEntry,
  TareContributor,
  TareContributorError,
  TareThread,
  TareToolDenial,
} from "./TareContributors.ts";
import * as TareEngine from "./TareEngine.ts";

export type { TareThread } from "./TareContributors.ts";

export interface TareQueryAdditions {
  readonly environment: Readonly<Record<string, string>>;
  /** Appended to Claude's system prompt: an orchestrator's role, else empty. */
  readonly instructions: string;
  /** Whether `preToolUse` can refuse a call, so a process that it cannot never asks. */
  readonly guardsTools: boolean;
}

const NOTHING: TareQueryAdditions = {
  environment: {},
  instructions: "",
  guardsTools: false,
};

export function isOrchestratorThread(thread: Pick<TareThread, "tags" | "lineage">) {
  return isTareOrchestratorThread(thread);
}

/**
 * Whether a conversation follows tare's autonomy dial. A task an agent delegated does: it is a
 * conversation of its own in the project, and at `high` the developer expects it carried on like
 * any other. An inline subagent or a workflow step does not, since its turn ending is its answer
 * to the parent; neither does one delegated from another environment, whose dial is elsewhere.
 */
export function followsAutonomyDial(thread: TareThread): boolean {
  if (thread.lineage?.workflowStep === true || thread.delegatedFrom != null) return false;
  return (
    thread.lineage?.relationshipToParent !== "subagent" ||
    (thread.id !== undefined && isDelegatedTaskThread(ThreadId.make(thread.id)))
  );
}

/**
 * `tare.term.start`'s environment: `TARE_PANEL_SESSION` puts the session on the dial at
 * `SessionStart` and `TARE_PANEL_SCOPE` says which project's dial it follows, the stop cap lets a
 * long run carry on, `TARE_STATION=project` marks an orchestrator. Off the dial both panel
 * variables are blank, so inherited ones can neither join the session nor lend it a scope.
 */
function tareSessionEnvironment(input: {
  readonly nativeThreadId: string;
  readonly projectId: string | null;
  readonly orchestrator: boolean;
  readonly followsDial: boolean;
}): Record<string, string> {
  return {
    ...(input.followsDial
      ? {
          TARE_PANEL_SESSION: input.nativeThreadId,
          TARE_PANEL_SCOPE: input.projectId ?? "",
          CLAUDE_CODE_STOP_HOOK_BLOCK_CAP: "60",
        }
      : { TARE_PANEL_SESSION: "", TARE_PANEL_SCOPE: "" }),
    ...(input.orchestrator ? { TARE_STATION: "project" } : {}),
  };
}

export class TareThreads extends Context.Service<
  TareThreads,
  {
    readonly forQuery: (input: {
      readonly thread: TareThread;
      readonly cwd: string | null;
      readonly nativeThreadId: string;
    }) => Effect.Effect<TareQueryAdditions>;
    /** False while no contributor has anything to say, so a caller can skip reading for it. */
    readonly hasTurnContext: boolean;
    /** What tare puts ahead of a message, as `appContext` entries; nothing when nothing applies. */
    readonly turnContext: (input: {
      readonly thread: TareThread;
      readonly threadId: string;
      readonly driver: string;
      /** The provider's own id for the conversation, once it has one. */
      readonly nativeThreadId: string | null;
      readonly cwd: string | null;
      readonly prompt: string;
    }) => Effect.Effect<ReadonlyArray<TareContextEntry>>;
    /** Asked before a Claude tool call runs; the first contributor to refuse it decides. */
    readonly preToolUse: (input: {
      readonly thread: TareThread;
      readonly threadId: string;
      readonly tool: string;
      readonly input: unknown;
      readonly cwd: string | null;
    }) => Effect.Effect<TareToolDenial | null>;
  }
>()("t3/tare/TareThreads") {}

/** An entry the adapters can send: a key that is safe inside a tag, and no more than a note holds. */
function sendable(entry: TareContextEntry): ReadonlyArray<TareContextEntry> {
  if (entry.text.trim() === "") return [];
  const key = entry.key.replace(/[^\w.-]/g, "_");
  const bytes = Buffer.from(entry.text);
  if (bytes.byteLength <= MCP_APP_MODEL_CONTEXT_MAX_BYTES) return [{ key, text: entry.text }];
  const cut = bytes.subarray(0, MCP_APP_MODEL_CONTEXT_MAX_BYTES).toString();
  const lastLine = cut.lastIndexOf("\n");
  // A cut inside a character decodes to U+FFFD; whole lines never end in one.
  return [{ key, text: lastLine > 0 ? cut.slice(0, lastLine) : cut.replace(/\uFFFD+$/, "") }];
}

export const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const engine = yield* TareEngine.TareEngine;
  const contributors = yield* TareContributors.TareContributors;

  // Its Python hook, when one is registered, is read at each call: a process outlives a change.
  const contribution = <A>(
    contributor: TareContributor,
    driver: string,
    ask: () => Effect.Effect<A, TareContributorError>,
    nothing: A,
  ) =>
    engine.runs({ area: contributor.area, replaces: contributor.replaces, driver }).pipe(
      Effect.flatMap((runs) => (runs ? Effect.suspend(ask) : Effect.succeed(nothing))),
      Effect.catchCause((cause) =>
        Effect.logWarning("tare contributor failed", {
          contributor: contributor.name,
          cause,
        }).pipe(Effect.as(nothing)),
      ),
    );

  const turnContext: TareThreads["Service"]["turnContext"] = Effect.fn("TareThreads.turnContext")(
    function* (input) {
      const context = {
        thread: input.thread,
        threadId: input.threadId,
        projectId: input.thread.projectId ?? null,
        driver: input.driver,
        cwd: input.cwd,
        prompt: input.prompt,
        sessionId:
          input.driver === TareEngine.CLAUDE_DRIVER && input.nativeThreadId !== null
            ? input.nativeThreadId
            : `t3:${input.threadId}`,
      };
      const entries = yield* Effect.forEach(
        contributors,
        (contributor) => {
          const ask = contributor.turnContext;
          return ask === undefined
            ? Effect.succeed<ReadonlyArray<TareContextEntry>>([])
            : contribution(contributor, input.driver, () => ask(context), []);
        },
        { concurrency: "unbounded" },
      );
      return entries.flat().flatMap(sendable);
    },
  );

  const preToolUse: TareThreads["Service"]["preToolUse"] = Effect.fn("TareThreads.preToolUse")(
    function* (input) {
      for (const contributor of contributors) {
        const ask = contributor.preToolUse;
        if (ask === undefined) continue;
        const denial = yield* contribution(
          contributor,
          TareEngine.CLAUDE_DRIVER,
          () => ask(input),
          null,
        );
        if (denial !== null) return denial;
      }
      return null;
    },
  );

  const always = (input: Parameters<TareThreads["Service"]["forQuery"]>[0]) => ({
    ...NOTHING,
    environment: {
      ...tareSessionEnvironment({
        nativeThreadId: input.nativeThreadId,
        projectId: input.thread.projectId ?? null,
        orchestrator: isOrchestratorThread(input.thread),
        followsDial: followsAutonomyDial(input.thread),
      }),
      ...engine.standDownEnvironment(),
    },
    guardsTools: contributors.some(
      (contributor) => contributor.preToolUse !== undefined && engine.isNative(contributor.area),
    ),
  });

  // The role only: what stands in the project changes, and comes with each message instead.
  const forQuery: TareThreads["Service"]["forQuery"] = (input) =>
    Effect.sync(() => {
      const base = always(input);
      return isOrchestratorThread(input.thread) && input.cwd !== null
        ? { ...base, instructions: projectRole(path.basename(input.cwd)) }
        : base;
    });

  return TareThreads.of({
    forQuery,
    hasTurnContext: contributors.some(
      (contributor) => contributor.turnContext !== undefined && engine.isNative(contributor.area),
    ),
    turnContext,
    preToolUse,
  });
});

/** Brings the engine with it for whoever else asks what is native. */
export const layer = Layer.effect(TareThreads, make).pipe(
  Layer.provide(TareContributors.layer),
  Layer.provideMerge(TareEngine.layer),
);
