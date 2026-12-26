/**
 * tare's autonomy for a conversation: the level it carries on at, the dial that sets it, and what
 * the supervisor decided at its stops. The dial is tare's own file (`swarm/autonomy.json`), so the
 * Python reads the same levels; who acts on a level is `TareEngine`'s say.
 */
import { type ThreadId } from "@t3tools/contracts/baseSchemas";
import { type ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  TARE_AUTONOMY_DECISIONS_MAX,
  TareAutonomyDecisionEvent,
  type TareAutonomyDecision,
  type TareAutonomyDecisions,
  type TareAutonomyDecisionsInput,
} from "@t3tools/contracts/tare/supervisor";
import {
  TareLibraryError,
  type TareAutonomyLevel,
  type TareAutonomySource,
  type TareAutonomyState,
} from "@t3tools/contracts/tareLibrary";
import { AUTONOMY_LEVELS } from "@t3tools/tare-library/autonomy";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import { RUNAWAY_LIMIT } from "@t3tools/tare-supervisor/decide";
import * as DecisionLog from "@t3tools/tare-supervisor/decisionLog";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TareCarryOn from "./TareCarryOn.ts";
import * as TareEngine from "./TareEngine.ts";
import { followsAutonomyDial } from "./TareThreads.ts";

/** Stops the developer can scroll back through; the log itself is never trimmed. */
const DECISIONS_READ = 2000;
const DECISIONS_SHOWN = 12;
const WHY_SHOWN = 400;
const MESSAGE_SHOWN = 600;

export interface ThreadAutonomy {
  readonly level: TareAutonomyLevel;
  readonly from: TareAutonomySource;
  /** Tare3's own supervisor acts on this conversation, as against the Python's `Stop` hook. */
  readonly supervised: boolean;
  /** What the decision log knows the conversation by: its Claude session, else `t3:<thread>`. */
  readonly sessionId: string;
  /** Every id the log may hold for it. */
  readonly sessions: ReadonlyArray<string>;
}

export class TareAutonomy extends Context.Service<
  TareAutonomy,
  {
    readonly forThread: (threadId: ThreadId) => Effect.Effect<ThreadAutonomy, TareLibraryError>;
    readonly read: (threadId: ThreadId) => Effect.Effect<TareAutonomyState, TareLibraryError>;
    /** Turn the dial of the conversation's project. */
    readonly setDial: (input: {
      readonly threadId: ThreadId;
      readonly level: TareAutonomyLevel;
    }) => Effect.Effect<TareAutonomyState, TareLibraryError>;
    /** The dial as an agent may turn it: down, never up. */
    readonly lower: (input: {
      readonly threadId: ThreadId;
      readonly level: TareAutonomyLevel;
    }) => Effect.Effect<TareAutonomyState, TareLibraryError>;
    readonly decisions: (
      input: TareAutonomyDecisionsInput,
    ) => Effect.Effect<TareAutonomyDecisions, TareLibraryError>;
  }
>()("t3/tare/TareAutonomy") {}

const isEvent = Schema.is(TareAutonomyDecisionEvent);
const isLevel = (value: unknown): value is TareAutonomyLevel =>
  AUTONOMY_LEVELS.some((level) => level === value);
const text = (value: unknown) => (typeof value === "string" ? value : "");

function decisionOf(entry: DecisionLog.DecisionEntry): ReadonlyArray<TareAutonomyDecision> {
  if (!isEvent(entry.event)) return [];
  const round = entry.round;
  return [
    {
      at: text(entry.at),
      event: entry.event,
      why: text(entry.why).slice(0, WHY_SHOWN),
      message: text(entry.message).slice(0, MESSAGE_SHOWN),
      round: typeof round === "number" && Number.isInteger(round) && round >= 1 ? round : null,
      level: isLevel(entry.level) ? entry.level : null,
    },
  ];
}

const io = (operation: string) => (cause: unknown) =>
  new TareLibraryError({
    operation,
    reason: "io",
    detail: "tare's files could not be read or written.",
    cause,
  });

/** What an agent is told when it asks for a level above the dial's; null when it asks for less. */
export const agentRaiseRefusal = (dial: TareAutonomyLevel, level: TareAutonomyLevel) =>
  AUTONOMY_LEVELS.indexOf(level) <= AUTONOMY_LEVELS.indexOf(dial)
    ? null
    : new TareLibraryError({
        operation: "setAutonomyDial",
        reason: "invalid",
        detail: `Autonomy is at ${dial}. An agent can lower it, and only the developer can raise it.`,
      });

const make = Effect.fn("TareAutonomy.make")(function* (options: { readonly claudeHome: string }) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const library = yield* TareLibrary.TareLibrary;
  const engine = yield* TareEngine.TareEngine;
  const settings = yield* ServerSettings.ServerSettingsService;
  const carryOn = yield* TareCarryOn.TareCarryOn;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  // An instance nobody configured is named after its driver.
  const driverOf = (instanceId: ProviderInstanceId) =>
    settings.getSettings.pipe(
      Effect.map(({ providerInstances }) =>
        Object.hasOwn(providerInstances, instanceId)
          ? (providerInstances[instanceId]?.driver ?? instanceId)
          : instanceId,
      ),
      Effect.orElseSucceed(() => instanceId),
    );

  const lookUp = Effect.fn("TareAutonomy.lookUp")(function* (threadId: ThreadId) {
    const projection = yield* projections.getThreadRecords(threadId, ["providerThreads"]).pipe(
      Effect.mapError(
        (cause) =>
          new TareLibraryError({
            operation: "readAutonomy",
            reason: "not-found",
            detail: "This conversation could not be read.",
            cause,
          }),
      ),
    );
    const { thread } = projection;
    const claude = projection.providerThreads.filter(
      (candidate) => candidate.driver === TareEngine.CLAUDE_DRIVER,
    );
    // The Claude session tare's hooks know this conversation by: its active one, else its last.
    const claudeSession =
      (claude.find((candidate) => candidate.id === thread.activeProviderThreadId) ?? claude.at(-1))
        ?.nativeThreadRef?.nativeId ?? null;
    const own = `t3:${threadId}`;
    const state = yield* library.readAutonomy({
      sessionId: claudeSession,
      scope: thread.projectId,
    });
    const supervised = yield* engine.runs({
      area: "supervisor",
      replaces: "swarm-autonomy",
      driver: yield* driverOf(thread.providerInstanceId),
    });
    return {
      thread,
      state,
      supervised,
      claudeSession,
      sessionId: claudeSession ?? own,
      sessions: [own, ...claude.flatMap((candidate) => candidate.nativeThreadRef?.nativeId ?? [])],
    };
  });

  /** The Python puts a session on the dial at `SessionStart`; here every conversation is on it. */
  const levelOf = (found: Effect.Success<ReturnType<typeof lookUp>>) => {
    if (!followsAutonomyDial(found.thread)) return { level: "normal", from: "none" } as const;
    if (!found.supervised)
      return found.state.thread ?? ({ level: "normal", from: "none" } as const);
    return found.state.thread?.from === "own"
      ? found.state.thread
      : ({ level: found.state.dial, from: "project" } as const);
  };

  const stateOf = (found: Effect.Success<ReturnType<typeof lookUp>>): TareAutonomyState => ({
    installed: found.state.installed || engine.isNative("supervisor"),
    native: found.supervised,
    dial: found.state.dial,
    thread: found.supervised ? levelOf(found) : found.state.thread,
  });

  const forThread: TareAutonomy["Service"]["forThread"] = Effect.fn("TareAutonomy.forThread")(
    function* (threadId) {
      const found = yield* lookUp(threadId);
      return {
        ...levelOf(found),
        supervised: found.supervised,
        sessionId: found.sessionId,
        sessions: found.sessions,
      };
    },
  );

  const read: TareAutonomy["Service"]["read"] = Effect.fn("TareAutonomy.read")(
    function* (threadId) {
      const found = yield* lookUp(threadId);
      const state = stateOf(found);
      // Turning the dial to normal means nothing will be sent, whatever is still being asked.
      const deciding =
        found.supervised &&
        levelOf(found).level !== "normal" &&
        (yield* carryOn.deciding(threadId));
      return deciding ? { ...state, deciding } : state;
    },
  );

  const turn = Effect.fn("TareAutonomy.turn")(function* (
    input: { readonly threadId: ThreadId; readonly level: TareAutonomyLevel },
    by: "developer" | "agent",
  ) {
    const found = yield* lookUp(input.threadId);
    if (by === "agent") {
      const refusal = agentRaiseRefusal(found.state.dial, input.level);
      if (refusal !== null) return yield* refusal;
    }
    yield* library.setAutonomyDial({
      level: input.level,
      // Joining puts a session that was off the dial on it, which can only raise its level:
      // that is the developer's to do, not an agent's.
      join: by === "agent" || found.claudeSession === null ? [] : [found.claudeSession],
      scope: found.thread.projectId,
      // A level typed into the conversation itself wins over the dial: a conversation turned
      // down from its own control, or by its agent, has not come down until that goes as well.
      lower: found.sessions,
    });
    return yield* read(input.threadId);
  });

  const decisions: TareAutonomy["Service"]["decisions"] = Effect.fn("TareAutonomy.decisions")(
    function* (input) {
      const found = yield* lookUp(input.threadId);
      const entries = yield* DecisionLog.recent(options.claudeHome, DECISIONS_READ).pipe(
        Effect.mapError(io("readAutonomyDecisions")),
      );
      const held = yield* carryOn.get(input.threadId);
      return {
        carriedOn: held.continues,
        limit: RUNAWAY_LIMIT,
        decisions: entries
          .filter((entry) => found.sessions.includes(text(entry.session)))
          .flatMap(decisionOf)
          .slice(-Math.min(input.limit ?? DECISIONS_SHOWN, TARE_AUTONOMY_DECISIONS_MAX))
          .toReversed(),
      };
    },
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
  );

  return TareAutonomy.of({
    forThread,
    read,
    setDial: Effect.fn("TareAutonomy.setDial")((input) => turn(input, "developer")),
    lower: Effect.fn("TareAutonomy.lower")((input) => turn(input, "agent")),
    decisions,
  });
});

export const layer = Layer.effect(
  TareAutonomy,
  Effect.flatMap(TareEngine.tareHome, (claudeHome) => make({ claudeHome })),
);
