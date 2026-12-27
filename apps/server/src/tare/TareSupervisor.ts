/**
 * tare's supervisor: when a conversation on the autonomy dial stops, it stands in for the
 * developer and sends what they would say as an ordinary message, so every provider is carried on
 * the same way. Counts live in memory and events are read from now on: a restart answers no old stop.
 */
import {
  CommandId,
  MessageId,
  type ProjectId,
  type RunId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2Actor,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { type TareAutonomyLevel } from "@t3tools/contracts/tareLibrary";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import {
  ENDING_PROMPT_SIGNATURE,
  REVIEW_PROMPT_SIGNATURE,
} from "@t3tools/tare-library/promptSignatures";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import { youProfileOfPreferences } from "@t3tools/tare-library/you";
import * as Agenda from "@t3tools/tare-supervisor/agenda";
import { conversation, lastAssistantText, type Turn } from "@t3tools/tare-supervisor/conversation";
import { CONTINUE_INSTRUCTION, decide, RUNAWAY_LIMIT } from "@t3tools/tare-supervisor/decide";
import * as DecisionLog from "@t3tools/tare-supervisor/decisionLog";
import {
  endingVerdict,
  historyLines,
  idleHandbackWhy,
  NO_ANSWER_WHY,
  noteIdle,
  ranAnything,
  readEnding,
  toldSince,
  withAgendaItems,
  withoutRepeat,
} from "@t3tools/tare-supervisor/ending";
import {
  REPOSITORY_GIT,
  repositoryState,
  WORKSPACE_GIT,
  workspaceState,
} from "@t3tools/tare-supervisor/gitState";
import * as Persona from "@t3tools/tare-supervisor/persona";
import { endingPrompt, reviewPrompt } from "@t3tools/tare-supervisor/prompts";
import { asInstruction, keepsGoing, parse, screen } from "@t3tools/tare-supervisor/screen";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import * as TareAutonomy from "./TareAutonomy.ts";
import * as TareCarryOn from "./TareCarryOn.ts";
import * as TareEngine from "./TareEngine.ts";
import * as TareModel from "./TareModel.ts";
import { followsAutonomyDial, isOrchestratorThread } from "./TareThreads.ts";
import { developerTyped, ranShellCommand, threadTurns } from "./threadTurns.ts";

/** Runs whose turns the supervisor reads back; the reviewer's own budget is far smaller. */
const RUNS_READ = 12;
const GIT_TIMEOUT = "15 seconds";
const WORKSPACE_SURVEYS = 8;
const CARRY_ON_MESSAGE = "message:tare-autonomy:";

const isCarryOn = (messageId: MessageId) => messageId.startsWith(CARRY_ON_MESSAGE);

export class TareSupervisorError extends Schema.TaggedError<TareSupervisorError>()(
  "TareSupervisorError",
  { operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `tare's supervisor could not ${this.operation}.`;
  }
}

export interface SupervisedThread extends Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "projectId"
  | "archivedAt"
  | "latestRunId"
  | "activeRunId"
  | "pendingRuntimeRequest"
  | "pendingBackgroundTasks"
  | "runningSubagentCount"
  | "tags"
  | "lineage"
  | "delegatedFrom"
> {
  /** Where the conversation works: its worktree, else its project's folder. */
  readonly cwd: string | null;
}

/** What the supervisor reads of a conversation and does to one. */
export interface SupervisedThreads {
  readonly events: Stream.Stream<OrchestrationV2DomainEvent, TareSupervisorError>;
  readonly thread: (
    threadId: ThreadId,
  ) => Effect.Effect<SupervisedThread | null, TareSupervisorError>;
  readonly history: (threadId: ThreadId) => Effect.Effect<
    {
      /** The newest runs' items. */
      readonly items: ReadonlyArray<OrchestrationV2TurnItem>;
      /** What the developer first asked for, when `items` no longer reach back to it. */
      readonly opening: Turn | null;
      /** When the developer last typed, in epoch seconds; 0 when they never have. */
      readonly typedAtSeconds: number;
    },
    TareSupervisorError
  >;
  readonly author: (
    threadId: ThreadId,
    messageId: MessageId,
  ) => Effect.Effect<OrchestrationV2Actor | null, TareSupervisorError>;
  /** Accept the approval a provider turn waits on. */
  readonly approve: (
    threadId: ThreadId,
    requestId: RuntimeRequestId,
  ) => Effect.Effect<void, TareSupervisorError>;
  readonly send: (input: {
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly text: string;
  }) => Effect.Effect<void, TareSupervisorError>;
}

/**
 * Whether the stop of `runId` is the supervisor's to answer. Not while the conversation waits on
 * the developer or on work that will wake it, and never for one an agent started for itself or a
 * project's orchestrator, whose turn is over once it has answered.
 */
const supervises = (thread: SupervisedThread, runId: RunId) =>
  thread.archivedAt === null &&
  thread.cwd !== null &&
  followsAutonomyDial(thread) &&
  !isOrchestratorThread(thread) &&
  thread.latestRunId === runId &&
  (thread.activeRunId === null || thread.activeRunId === runId) &&
  thread.pendingRuntimeRequest === null &&
  (thread.pendingBackgroundTasks ?? []).length === 0 &&
  (thread.runningSubagentCount ?? 0) === 0;

/** Requests that ask leave to act. A question or a form is still the developer's to answer. */
const APPROVAL_KINDS: ReadonlySet<OrchestrationV2RuntimeRequest["kind"]> = new Set([
  "command",
  "file-read",
  "file-change",
  "permission",
]);
const isApprovalKind = (kind: OrchestrationV2RuntimeRequest["kind"]) => APPROVAL_KINDS.has(kind);

const ReviewAnswer = Schema.Struct({
  action: Schema.String,
  message: Schema.String,
  why: Schema.String,
});

const EndingAnswer = Schema.Struct({
  answer: Schema.String,
  why: Schema.String,
  approach: Schema.optional(Schema.String),
  items: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.optional(Schema.Union([Schema.Number, Schema.String])),
        task: Schema.String,
        approach: Schema.optional(Schema.String),
      }),
    ),
  ),
});

/** The rules read the model's answer as the text it wrote. */
const asWritten = (answer: typeof ReviewAnswer.Type | typeof EndingAnswer.Type) =>
  JSON.stringify(answer);

interface TareSupervisor {
  readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
}

export const make = Effect.fn("TareSupervisor.make")(function* (options: {
  readonly claudeHome: string;
  readonly threads: SupervisedThreads;
  /** How the developer works in every project (`youProfile`'s text), read at each stop. */
  readonly everywhere: Effect.Effect<string>;
  /** The level a conversation carries on at, and whether carrying it on is Tare3's job. */
  readonly autonomy: TareAutonomy.TareAutonomy["Service"]["forThread"];
}) {
  const { claudeHome, threads, everywhere } = options;
  const carryOn = yield* TareCarryOn.TareCarryOn;
  const model = yield* TareModel.TareModel;
  const agenda = yield* Agenda.TareAgenda;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const files = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
  // A run's completion is reported again when its checkpoint is captured.
  const answered = new Map<ThreadId, RunId>();
  // That report can arrive after a restart, when `answered` no longer holds the run: a stop from
  // before this supervisor started was answered, or left alone, by the one before it.
  const startedAtMs = yield* Clock.currentTimeMillis;

  /** One git command's output, stripped; empty when it fails, as the reviewer is shown it. */
  const git = Effect.fn("TareSupervisor.git")(
    function* (cwd: string, args: ReadonlyArray<string>) {
      const handle = yield* spawner.spawn(
        ChildProcess.make("git", ["-C", cwd, ...args], { stdin: "ignore", stderr: "ignore" }),
      );
      const [stdout, exitCode] = yield* Effect.all(
        [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
        { concurrency: 2 },
      );
      return Number(exitCode) === 0 ? stdout.trim() : "";
    },
    Effect.scoped,
    Effect.timeoutOption(GIT_TIMEOUT),
    Effect.map(Option.getOrElse(() => "")),
    Effect.orElseSucceed(() => ""),
  );

  const survey = <Commands extends Readonly<Record<string, ReadonlyArray<string>>>>(
    cwd: string,
    commands: Commands,
  ) =>
    Effect.all(
      Object.fromEntries(
        Object.entries(commands).map(([name, args]) => [name, git(cwd, args)]),
      ) as { readonly [Name in keyof Commands]: Effect.Effect<string> },
      { concurrency: "unbounded" },
    );

  /** `supervisor.git_state`: one repository, or a folder holding a checkout per change. */
  const gitState = Effect.fn("TareSupervisor.gitState")(
    function* (repo: string) {
      const holdsCheckout = (dir: string) => fs.exists(path.join(dir, ".git"));
      const children = (yield* holdsCheckout(repo))
        ? []
        : yield* fs.readDirectory(repo).pipe(Effect.map((names) => names.toSorted()));
      const checkouts = yield* Effect.filter(children, (name) =>
        holdsCheckout(path.join(repo, name)),
      );
      if (checkouts.length === 0) return repositoryState(yield* survey(repo, REPOSITORY_GIT));
      const trees = yield* Effect.forEach(
        checkouts,
        (name) =>
          survey(path.join(repo, name), WORKSPACE_GIT).pipe(
            Effect.map((tree) => ({ name, ...tree })),
          ),
        { concurrency: WORKSPACE_SURVEYS },
      );
      return workspaceState(trees, Math.floor((yield* Clock.currentTimeMillis) / 1000));
    },
    Effect.orElseSucceed(() => ""),
  );

  const record = (entry: DecisionLog.DecisionEntry) =>
    files(DecisionLog.append(claudeHome, entry)).pipe(
      // A decision that could not be written down still stands, as in the Python.
      Effect.catchCause((cause) => Effect.logWarning("tare decision not recorded", { cause })),
    );

  interface Stop {
    readonly threadId: ThreadId;
    readonly repo: string;
    readonly session: string;
    readonly level: TareAutonomyLevel;
    readonly continues: number;
    readonly idle: number;
    readonly turns: ReadonlyArray<Turn>;
    readonly typedAtSeconds: number;
  }

  /** `medium`: what the developer would type now, screened in code; null lets it stop. */
  const review = Effect.fn("TareSupervisor.review")(function* (stop: Stop) {
    const { opening, tail } = conversation(stop.turns);
    const answer = yield* model.ask({
      signature: REVIEW_PROMPT_SIGNATURE,
      prompt: reviewPrompt({
        repo: path.basename(stop.repo),
        level: stop.level,
        profile: yield* files(Persona.load(claudeHome, stop.repo)),
        you: yield* everywhere,
        opening,
        git: yield* gitState(stop.repo),
        plan: "",
        tail,
        round: stop.continues,
      }),
      schema: ReviewAnswer,
      cwd: stop.repo,
      readOnlyTools: true,
      timeout: "150 seconds",
    });
    const read = Option.isSome(answer) ? parse(asWritten(answer.value)) : null;
    // No answer: read the conversation's own last words instead of guessing at the reviewer's.
    // The Python records nothing here; this does, so the developer is shown why it carried on.
    const verdict =
      read === null
        ? (({ keepGoing, reason }) =>
            keepGoing
              ? { action: "reprompt" as const, message: CONTINUE_INSTRUCTION, why: reason }
              : {
                  action: "stop" as const,
                  message: "",
                  why: `the supervisor gave no answer, and ${reason}`,
                })(decide(lastAssistantText(stop.turns), stop.continues))
        : screen(read, { continuesSoFar: stop.continues, limit: RUNAWAY_LIMIT, level: stop.level });
    yield* record(DecisionLog.verdictEntry(stop, verdict));
    return keepsGoing(verdict) ? asInstruction(verdict) : null;
  });

  /** `high`: how the work really ended. Not screened for production, as in the Python. */
  const judge = Effect.fn("TareSupervisor.judge")(function* (stop: Stop) {
    const handBack = (why: string) =>
      record(DecisionLog.handbackEntry(stop, why)).pipe(Effect.as(null));
    const idle = noteIdle({
      continues: stop.continues,
      ran: ranAnything(stop.turns),
      idle: stop.idle,
    });
    yield* carryOn.setIdle(stop.threadId, idle.idle);
    if (idle.handBack) return yield* handBack(idleHandbackWhy(lastAssistantText(stop.turns)));

    const told = toldSince(
      yield* files(DecisionLog.recent(claudeHome, 400)),
      stop.session,
      stop.typedAtSeconds,
    );
    const { opening, tail } = conversation(stop.turns);
    const answer = yield* model.ask({
      signature: ENDING_PROMPT_SIGNATURE,
      prompt: endingPrompt({
        project: path.basename(stop.repo),
        round: stop.continues + 1,
        transcript: "",
        profile: yield* files(Persona.load(claudeHome, stop.repo)),
        you: yield* everywhere,
        opening,
        state: yield* gitState(stop.repo),
        tail,
        history: historyLines(told),
        agenda: Agenda.renderAgenda(yield* agenda.items(stop.repo)),
      }),
      schema: EndingAnswer,
      cwd: stop.repo,
      readOnlyTools: true,
      timeout: "120 seconds",
    });
    const read = readEnding(Option.isSome(answer) ? asWritten(answer.value) : null);
    if (read === null) return yield* handBack(NO_ANSWER_WHY);
    const checked = withoutRepeat(read, told);
    const said =
      checked.answer === "next" && checked.items
        ? withAgendaItems(checked, yield* agenda.give(stop.repo, checked.items, stop.session))
        : checked;
    const verdict = endingVerdict(said, stop.continues);
    yield* record(DecisionLog.verdictEntry(stop, verdict, said));
    return keepsGoing(verdict) ? asInstruction(verdict) : null;
  });

  /**
   * The developer may have taken the conversation back, or turned the dial, while the model was
   * asked: a message judged at one level is not sent at another.
   */
  const stillAt = Effect.fn("TareSupervisor.stillAt")(function* (
    threadId: ThreadId,
    runId: RunId,
    level: TareAutonomyLevel,
  ) {
    const thread = yield* threads.thread(threadId);
    if (thread === null || !supervises(thread, runId)) return false;
    const now = yield* options.autonomy(threadId);
    return now.supervised && now.level === level;
  });

  const answer = Effect.fn("TareSupervisor.answer")(function* (threadId: ThreadId, runId: RunId) {
    const thread = yield* threads.thread(threadId);
    if (thread === null || thread.cwd === null || !supervises(thread, runId)) return;
    const { level, supervised, sessionId } = yield* options.autonomy(threadId);
    if (!supervised) return;
    if (level === "normal") return yield* carryOn.reset(threadId);
    answered.set(threadId, runId);

    const history = yield* threads.history(threadId);
    const told = history.items.filter((item) => item.runId === runId);
    // A `!` command is the developer's own; the agent did nothing to judge.
    if (ranShellCommand(told)) return yield* carryOn.reset(threadId);
    if (developerTyped(told)) {
      yield* carryOn.reset(threadId);
    }
    const held = yield* carryOn.get(threadId);
    const turns = threadTurns(history.items);
    const stop: Stop = {
      threadId,
      // Autonomy is held per repository: a conversation in a package is its repository's.
      repo: (yield* git(thread.cwd, ["rev-parse", "--show-toplevel"])) || thread.cwd,
      session: sessionId,
      level,
      continues: held.continues,
      idle: held.idle,
      turns: history.opening === null ? turns : [history.opening, ...turns],
      typedAtSeconds: history.typedAtSeconds,
    };
    const message = yield* level === "medium" ? review(stop) : judge(stop);
    if (message === null || !(yield* stillAt(threadId, runId, level))) {
      return yield* carryOn.reset(threadId);
    }
    yield* carryOn.carriedOn(threadId, level);
    yield* threads.send({
      projectId: thread.projectId,
      threadId,
      runId,
      text: message.trimEnd(),
    });
  });

  const stopped = Effect.fn("TareSupervisor.stopped")(
    function* (threadId: ThreadId, runId: RunId) {
      // Set before the first read, so a client that asks as soon as it sees the stop is told.
      yield* carryOn.setDeciding(threadId, true);
      return yield* answer(threadId, runId);
    },
    (effect, threadId) => effect.pipe(Effect.ensuring(carryOn.setDeciding(threadId, false))),
  );

  // High never waits for the developer, whatever the conversation's permissions ask for.
  const approve = Effect.fn("TareSupervisor.approve")(function* (
    threadId: ThreadId,
    request: OrchestrationV2RuntimeRequest,
  ) {
    if (request.status !== "pending" || !isApprovalKind(request.kind)) return;
    if (request.responseCapability.type !== "live") return;
    const thread = yield* threads.thread(threadId);
    if (thread === null || thread.archivedAt !== null || !followsAutonomyDial(thread)) return;
    const { level, supervised } = yield* options.autonomy(threadId);
    if (!supervised || level !== "high") return;
    yield* threads.approve(threadId, request.id);
  });

  const handle: TareSupervisor["handle"] = Effect.fn("TareSupervisor.handle")(
    function* (event) {
      if (event.type === "runtime-request.updated") {
        return yield* approve(event.threadId, event.payload);
      }
      if (event.type !== "run.updated") return;
      const run: OrchestrationV2Run = event.payload;
      switch (run.status) {
        case "completed":
          if (answered.get(event.threadId) === run.id) return;
          if (run.completedAt !== null && DateTime.toEpochMillis(run.completedAt) < startedAtMs) {
            return;
          }
          return yield* stopped(event.threadId, run.id);
        case "interrupted":
        case "cancelled":
        case "rolled_back":
        case "failed":
          return yield* carryOn.reset(event.threadId);
        case "preparing":
        case "starting":
        case "running": {
          // A run the developer started ends the carrying on, so the tool guard lifts with it.
          if (isCarryOn(run.userMessageId)) return;
          if ((yield* carryOn.get(event.threadId)).continues === 0) return;
          if ((yield* threads.author(event.threadId, run.userMessageId)) === "user") {
            yield* carryOn.reset(event.threadId);
          }
          return;
        }
        default:
          return;
      }
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("tare supervisor failed at a stop", {
            threadId: event.threadId,
            cause,
          }),
        ),
      ),
  );

  const start: TareSupervisor["start"] = Effect.fn("TareSupervisor.start")(function* () {
    // One conversation's stops are answered in order; a slow model call holds up only its own.
    const reactions = yield* KeyedLock.makeRunner<ThreadId>();
    yield* forkParked(
      Stream.runForEach(threads.events, (event) =>
        event.type === "run.updated" || event.type === "runtime-request.updated"
          ? reactions.run(event.threadId, handle(event))
          : Effect.void,
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("tare supervisor event stream failed", { cause }),
        ),
      ),
    );
  });

  return { start, handle } satisfies TareSupervisor;
});

const failed = (operation: string) => (cause: unknown) =>
  new TareSupervisorError({ operation, cause });

/** The supervisor's reads and its one write, over the orchestrator. */
const supervisedThreads = Effect.gen(function* () {
  const management = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectStore.ProjectStoreV2;

  const thread: SupervisedThreads["thread"] = Effect.fn("TareSupervisor.thread")(
    function* (threadId) {
      const shell = yield* management.getThreadShell(threadId);
      if (shell === null) return null;
      const project =
        shell.worktreePath === null
          ? Option.getOrUndefined(yield* projects.get(shell.projectId))
          : undefined;
      return { ...shell, cwd: shell.worktreePath ?? project?.workspaceRoot ?? null };
    },
    Effect.mapError(failed("read the conversation")),
  );

  const history: SupervisedThreads["history"] = Effect.fn("TareSupervisor.history")(
    function* (threadId) {
      const { runs } = yield* management.getThreadRecords(threadId, ["runs"], {
        latestRunLimit: RUNS_READ,
      });
      const { turnItems } = yield* management.getThreadRecords(threadId, ["turnItems"], {
        turnItemRunIds: runs.map((run) => run.id),
      });
      const { messages } = yield* management.getThreadRecords(threadId, ["messages"], {
        messageRoles: ["user"],
      });
      const typed = messages
        .filter((message) => message.createdBy === "user")
        .toSorted((left, right) => DateTime.Order(left.createdAt, right.createdAt));
      const first = typed.at(0);
      const last = typed.at(-1);
      return {
        items: turnItems,
        opening:
          first === undefined ||
          turnItems.some((item) => item.type === "user_message" && item.messageId === first.id)
            ? null
            : {
                role: "DEVELOPER" as const,
                text: first.text.trim(),
                at: DateTime.formatIso(first.createdAt),
              },
        typedAtSeconds: last === undefined ? 0 : DateTime.toEpochMillis(last.createdAt) / 1000,
      };
    },
    Effect.mapError(failed("read the conversation's turns")),
  );

  return {
    events: management
      .streamReactorEvents("lifecycle")
      .pipe(Stream.mapError(failed("read events"))),
    thread,
    history,
    author: (threadId, messageId) =>
      management.getMessagesById(threadId, [messageId]).pipe(
        Effect.map((messages) => messages.get(messageId)?.createdBy ?? null),
        Effect.mapError(failed("read who sent a message")),
      ),
    approve: (threadId, requestId) =>
      management
        .dispatch({
          type: "runtime-request.respond",
          // One answer for each request, however often it is reported.
          commandId: CommandId.make(`server:tare-autonomy:approve:${threadId}:${requestId}`),
          threadId,
          requestId,
          decision: "accept",
          createdBy: "system",
          creationSource: "server",
        })
        .pipe(Effect.asVoid, Effect.mapError(failed("approve a request"))),
    send: (input) =>
      management
        .sendToThread({
          projectId: input.projectId,
          // One carry-on for each stop, however often the stop is reported.
          commandId: CommandId.make(`server:tare-autonomy:${input.threadId}:${input.runId}`),
          threadId: input.threadId,
          messageId: MessageId.make(`${CARRY_ON_MESSAGE}${input.threadId}:${input.runId}`),
          text: input.text,
          attachments: [],
          // Never steered into a turn the developer started meanwhile.
          mode: "queue",
          createdBy: "system",
          creationSource: "server",
        })
        .pipe(Effect.asVoid, Effect.mapError(failed("send the next message"))),
  } satisfies SupervisedThreads;
});

/** The running supervisor, with the autonomy service the transports read. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const supervisor = yield* make({
      claudeHome: yield* TareEngine.tareHome,
      threads: yield* supervisedThreads,
      everywhere: Effect.map(
        (yield* TareMemory.TareMemory).entries,
        ({ preferences }) => youProfileOfPreferences(preferences.map((loaded) => loaded.item)).text,
      ),
      autonomy: (yield* TareAutonomy.TareAutonomy).forThread,
    });
    yield* supervisor.start();
  }),
).pipe(
  Layer.provide(ProjectStore.layer),
  Layer.provideMerge(TareAutonomy.layer),
  Layer.provide(TareCarryOn.layer),
  Layer.provide(TareEngine.layer),
);
