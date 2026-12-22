/**
 * tare's learner on Tare3's own schedule. The Python tare's timer runs the same pass over the
 * same files with no lock shared with this process, so while it is installed Tare3 runs none.
 */
import * as NodeOS from "node:os";

import {
  TareLibraryError,
  type TareLearningPass,
  type TareLearningStandDown,
  type TareLearningStatus,
  type TareLessonStatus,
} from "@t3tools/contracts";
import * as TareCapabilities from "@t3tools/tare-capabilities/TareCapabilities";
import { TagReply } from "@t3tools/tare-capabilities/tag";
import * as Learner from "@t3tools/tare-learner/Learner";
import { transcriptProjects } from "@t3tools/tare-learner/projects";
import {
  HARVEST_PROMPT_SIGNATURE,
  PERSONA_PROMPT_SIGNATURE,
  REFLECT_PROMPT_SIGNATURE,
  TAG_PROMPT_SIGNATURE,
} from "@t3tools/tare-library/promptSignatures";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { withoutParentSpan } from "../serverActivation.ts";
import * as TareEngine from "./TareEngine.ts";
import * as TareModel from "./TareModel.ts";

const EVERY_MINUTES = 120;
const EVERY_MS = EVERY_MINUTES * 60_000;
/** The Python's `OnBootSec`: a server that has just started has other work first. */
const AFTER_START_MS = 5 * 60_000;
const LOOK_BACK_MS = 14 * 24 * 60 * 60_000;
/**
 * Several Tare3 servers can share one home (the desktop app beside a dev server) and would all
 * find the same pass due at the same moment, so a pass first claims this file under `swarm/`.
 */
const CLAIM_FILE = "learn.tare3.claim";
/** Longer than any pass: a claim this old was left by a server that died and whose pid was reused. */
const CLAIM_STALE_MS = 4 * 60 * 60_000;
const CLAIM_RETRY_MS = 10 * 60_000;

/** Whether the server that wrote a claim is still there to finish its pass. */
const processAlive = (pid: number) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Predicate.isObject(error) && error.code === "EPERM";
  }
};

const ReflectReply = Schema.Struct({
  feedback: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.String,
      rule: Schema.String,
      why: Schema.String,
      how: Schema.String,
      scope: Schema.String,
      kind: Schema.String,
      quote: Schema.String,
    }),
  ),
  findings: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      claim: Schema.String,
      why: Schema.String,
      apply: Schema.String,
      scope: Schema.String,
      tools: Schema.Array(Schema.String),
      tags: Schema.Array(Schema.String),
    }),
  ),
  procedures: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.String,
      steps: Schema.Array(Schema.String),
      matches: Schema.String,
    }),
  ),
});

const encodeReflectReply = Schema.encodeEffect(Schema.fromJsonString(ReflectReply));

/** The harvest and persona prompts ask for plain text; a structured call carries it in one field. */
const TextReply = Schema.Struct({ answer: Schema.String });
const TEXT_REPLY_NOTE =
  '\nGive that answer, exactly as asked for above, as the "answer" string of one JSON object: {"answer": "..."}';

export interface TareLearnerOptions {
  readonly claudeHome: string;
  /** Where the Python timer is installed, when its pass would read this same home. */
  readonly pythonTimerFiles: ReadonlyArray<string>;
  /** `TARE3_PYTHON_HOOKS=1`: every job stays with the Python. */
  readonly pythonHooksForced: boolean;
}

export class TareLearner extends Context.Service<
  TareLearner,
  {
    readonly status: Effect.Effect<TareLearningStatus>;
    /** Start a pass and return without waiting for it. A pass already running is a `conflict`. */
    readonly runNow: Effect.Effect<TareLearningStatus, TareLibraryError>;
    /** The scheduler's tick: run a pass when one is due, and wait for it. */
    readonly runDuePass: Effect.Effect<void>;
    readonly lessons: (
      status: TareLessonStatus | "all",
    ) => Effect.Effect<{ readonly lessons: ReadonlyArray<Learner.Lesson> }, TareLibraryError>;
    readonly settleLesson: (
      number: number,
      accept: boolean,
    ) => Effect.Effect<void, TareLibraryError>;
    readonly drafts: Effect.Effect<
      { readonly drafts: ReadonlyArray<Learner.SkillDraft> },
      TareLibraryError
    >;
    readonly draft: (name: string) => Effect.Effect<Learner.SkillDraft, TareLibraryError>;
    readonly acceptDraft: (
      name: string,
    ) => Effect.Effect<{ readonly path: string }, TareLibraryError>;
    readonly rejectDraft: (name: string) => Effect.Effect<void, TareLibraryError>;
    readonly outcomes: Effect.Effect<
      { readonly outcomes: ReadonlyArray<Learner.Outcome> },
      TareLibraryError
    >;
  }
>()("t3/tare/TareLearner") {}

const STAND_DOWN_DETAIL: Record<TareLearningStandDown, string> = {
  "python-timer":
    "The Python tare's learn timer is installed and runs this pass itself. Remove it with `tare learn --uninstall` to let Tare3 learn.",
  "python-forced": "TARE3_PYTHON_HOOKS=1 leaves learning to the Python tare.",
};

const toWire = (error: Learner.LearnerError) =>
  new TareLibraryError({
    operation: `tareLearning.${error.operation}`,
    reason: error.reason,
    detail: error.detail,
    cause: error.cause,
  });

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const toPass = (record: Learner.PassRecord): TareLearningPass => ({
  started: record.started,
  finished: record.finished,
  ok: record.ok,
  projects: record.projects,
  findings: record.findings,
  personas: record.personas,
  memories: record.memories,
  drafts: record.drafts,
  held: record.held,
  disputed: record.disputed,
  reflected: record.reflected,
  lessons: record.lessons,
  repaired: record.repaired,
  errors: record.errors,
  summary: Learner.summary(record),
});

export const make = Effect.fn("TareLearner.make")(function* (options: TareLearnerOptions) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const learner = yield* Learner.Learner;
  const model = yield* TareModel.TareModel;
  const memory = yield* TareMemory.TareMemory;
  const store = yield* TareLibrary.TareLibraryStore;
  const capabilities = yield* TareCapabilities.TareCapabilities;
  const scope = yield* Effect.scope;
  const { claudeHome } = options;
  const startedAtMs = yield* Clock.currentTimeMillis;
  const busy = yield* Ref.make(false);
  // A pass whose record could not be written must not be tried again on every tick.
  const lastAttemptMs = yield* Ref.make(0);
  const due = DueHint.make();

  const claimFile = path.join(claudeHome, "swarm", CLAIM_FILE);
  const writeClaim = fs.writeFileString(claimFile, `${process.pid}\n`, { flag: "wx" }).pipe(
    Effect.as(true),
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "AlreadyExists" ? Effect.succeed(false) : Effect.fail(error),
    }),
  );
  /** The home's gate: false while another server's pass holds it, or when it cannot be written. */
  const claim = Effect.gen(function* () {
    yield* fs.makeDirectory(path.dirname(claimFile), { recursive: true });
    if (yield* writeClaim) return true;
    const holder = Number((yield* fs.readFileString(claimFile)).trim());
    const writtenAtMs = Option.match((yield* fs.stat(claimFile)).mtime, {
      onNone: () => 0,
      onSome: (at) => at.getTime(),
    });
    const ageMs = (yield* Clock.currentTimeMillis) - writtenAtMs;
    if (processAlive(holder) && ageMs < CLAIM_STALE_MS) return false;
    yield* fs.remove(claimFile, { force: true });
    return yield* writeClaim;
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("tare learner could not claim its pass", { error }).pipe(Effect.as(false)),
    ),
  );
  /** Both gates for a pass, this server's and the home's. False leaves them as they were. */
  const begin = Effect.gen(function* () {
    if (yield* Ref.getAndSet(busy, true)) return false;
    if (yield* claim) return true;
    yield* Ref.set(busy, false);
    return false;
  });
  const end = fs
    .remove(claimFile, { force: true })
    .pipe(Effect.ignore, Effect.andThen(Ref.set(busy, false)), Effect.andThen(due.invalidate));

  const standingDown = Effect.gen(function* () {
    if (options.pythonHooksForced) return "python-forced" as const;
    for (const file of options.pythonTimerFiles) {
      if (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))) {
        return "python-timer" as const;
      }
    }
    return null;
  });

  const lastStartedMs = learner.lastPass.pipe(
    Effect.map((last) =>
      Option.match(last, {
        onNone: () => null,
        onSome: (record) => {
          const at = Date.parse(record.started);
          return Number.isNaN(at) ? null : at;
        },
      }),
    ),
  );

  const nextDueMs = Effect.gen(function* () {
    const last = Math.max((yield* lastStartedMs) ?? 0, yield* Ref.get(lastAttemptMs));
    return Math.max(startedAtMs + AFTER_START_MS, last === 0 ? 0 : last + EVERY_MS);
  });

  const known = Effect.gen(function* () {
    const { findings, preferences } = yield* memory.entries;
    const proposals = yield* store.allProposals;
    return {
      entries: [...findings, ...preferences].map(({ item }) => ({
        kind: item.kind,
        name: item.name,
        body: item.body,
        superseded: item.supersededBy !== null,
      })),
      pending: proposals.filter((p) => p.status === "pending").map((p) => p.text),
      rejected: proposals.filter((p) => p.status === "rejected").map((p) => p.text),
    };
  }).pipe(Effect.orDie);

  const passInput = Effect.fn("TareLearner.passInput")(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const since = Math.min((yield* lastStartedMs) ?? nowMs, nowMs - LOOK_BACK_MS);
    let answered = 0;
    const asked = <A>(answer: Option.Option<A>) => {
      if (Option.isSome(answer)) answered += 1;
      return answer;
    };
    const input: Learner.PassInput = {
      ask: Effect.fn("TareLearner.ask")(function* (request) {
        const cwd = request.cwd ?? claudeHome;
        if (request.purpose === "reflect") {
          const reply = asked(
            yield* model.ask({
              signature: REFLECT_PROMPT_SIGNATURE,
              prompt: request.prompt,
              schema: ReflectReply,
              cwd,
              timeout: `${request.timeoutSeconds} seconds`,
            }),
          );
          if (Option.isSome(reply))
            return yield* encodeReflectReply(reply.value).pipe(Effect.orDie);
          // With no answer from any call this pass, the model is taken to be out and the
          // session waits for the next pass. After an answer, it is this session that failed.
          if (answered === 0) return yield* Effect.die(new Error("the model gave no answer"));
          return "";
        }
        const reply = asked(
          yield* model.ask({
            signature:
              request.purpose === "harvest" ? HARVEST_PROMPT_SIGNATURE : PERSONA_PROMPT_SIGNATURE,
            prompt: `${request.prompt}${TEXT_REPLY_NOTE}`,
            schema: TextReply,
            cwd,
            timeout: `${request.timeoutSeconds} seconds`,
          }),
        );
        return Option.match(reply, { onNone: () => "", onSome: ({ answer }) => answer });
      }),
      propose: (request) =>
        memory.propose(request).pipe(
          Effect.map((proposal) => Option.some(proposal.id)),
          Effect.catch((error) =>
            Effect.logWarning("tare learner could not file a proposal", { error }).pipe(
              Effect.as(Option.none<string>()),
            ),
          ),
        ),
      known,
      recall: (query, limit) => memory.recall(query, { limit }),
      rebuildCapabilities: capabilities
        .rebuild({
          ask: (prompt) =>
            model
              .ask({
                signature: TAG_PROMPT_SIGNATURE,
                prompt,
                schema: TagReply,
                cwd: claudeHome,
                timeout: "60 seconds",
              })
              .pipe(Effect.map(asked)),
        })
        .pipe(
          Effect.map(({ mined, tagged }) => ({
            transcripts: mined.transcripts,
            invocations: mined.invocations,
            tagged: tagged?.tagged ?? 0,
            tag_failed: tagged?.failed ?? 0,
          })),
        ),
      projects: transcriptProjects({ claudeHome, sinceMs: since }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      ),
    };
    return input;
  });

  /** One pass, for whoever `begin` let through. Its failures are in its record, or in the log. */
  const pass = Effect.gen(function* () {
    yield* Ref.set(lastAttemptMs, yield* Clock.currentTimeMillis);
    const record = yield* learner.runPass(yield* passInput());
    yield* Effect.logInfo("tare learn pass", { ok: record.ok, summary: Learner.summary(record) });
  }).pipe(
    Effect.catch((error) => Effect.logWarning("tare learn pass failed", { error })),
    Effect.ensuring(end),
    Effect.withSpan("TareLearner.pass"),
  );

  const status: TareLearner["Service"]["status"] = Effect.gen(function* () {
    const running = yield* Ref.get(busy);
    const why = yield* standingDown;
    const last = yield* learner.lastPass;
    return {
      running,
      standingDown: why,
      everyMinutes: EVERY_MINUTES,
      nextPassAt: running || why !== null ? null : iso(yield* nextDueMs),
      lastPass: Option.getOrNull(Option.map(last, toPass)),
    };
  });

  const runDuePass: TareLearner["Service"]["runDuePass"] = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    if ((yield* due.isIdle(nowMs)) || (yield* Ref.get(busy))) return;
    const version = yield* due.version;
    // The hint expires on its own, which is when the timer's file is looked for again.
    if ((yield* standingDown) !== null) return yield* due.record(version, Infinity, nowMs);
    const dueAt = yield* nextDueMs;
    if (dueAt > nowMs) return yield* due.record(version, dueAt, nowMs);
    // Another server on this home is learning; its record moves the next pass on.
    if (!(yield* begin)) return yield* due.record(version, nowMs + CLAIM_RETRY_MS, nowMs);
    yield* pass;
  });

  const runNow: TareLearner["Service"]["runNow"] = Effect.gen(function* () {
    const why = yield* standingDown;
    if (why !== null) {
      return yield* new TareLibraryError({
        operation: "tareLearning.runNow",
        reason: "conflict",
        detail: STAND_DOWN_DETAIL[why],
      });
    }
    if (!(yield* begin)) {
      return yield* new TareLibraryError({
        operation: "tareLearning.runNow",
        reason: "conflict",
        detail: "A learn pass is already running.",
      });
    }
    yield* pass.pipe(withoutParentSpan, Effect.forkIn(scope));
    return yield* status;
  });

  return TareLearner.of({
    status,
    runNow,
    runDuePass,
    lessons: Effect.fn("TareLearner.lessons")(function* (wanted) {
      return { lessons: yield* learner.lessons(wanted).pipe(Effect.mapError(toWire)) };
    }),
    settleLesson: Effect.fn("TareLearner.settleLesson")(function* (number, accept) {
      yield* learner.settleLesson(number, accept).pipe(Effect.mapError(toWire));
    }),
    drafts: learner.drafts.pipe(
      Effect.map((drafts) => ({ drafts })),
      Effect.mapError(toWire),
    ),
    draft: Effect.fn("TareLearner.draft")(function* (name) {
      return yield* learner.draft(name).pipe(Effect.mapError(toWire));
    }),
    acceptDraft: Effect.fn("TareLearner.acceptDraft")(function* (name) {
      return { path: yield* learner.acceptDraft(name).pipe(Effect.mapError(toWire)) };
    }),
    rejectDraft: Effect.fn("TareLearner.rejectDraft")(function* (name) {
      yield* learner.rejectDraft(name).pipe(Effect.mapError(toWire));
    }),
    outcomes: learner.outcomes.pipe(
      Effect.map((outcomes) => ({ outcomes })),
      Effect.mapError(toWire),
    ),
  });
});

/** The Python timer only ever learns from `~/.claude`: launchd's file on macOS, systemd's elsewhere. */
const pythonTimerFiles = Effect.fn("TareLearner.pythonTimerFiles")(function* (claudeHome: string) {
  const path = yield* Path.Path;
  const home = NodeOS.homedir();
  if (path.resolve(claudeHome) !== path.join(home, ".claude")) return [];
  return [
    path.join(home, "Library", "LaunchAgents", "com.tare.learn.plist"),
    path.join(home, ".config", "systemd", "user", "tare-learn.timer"),
  ];
});

export const layer = Layer.effect(
  TareLearner,
  Effect.gen(function* () {
    const claudeHome = yield* TareEngine.tareHome;
    const service = yield* make({
      claudeHome,
      pythonTimerFiles: yield* pythonTimerFiles(claudeHome),
      pythonHooksForced: yield* TareEngine.pythonHooksForced,
    });
    yield* (yield* Scheduler.Scheduler).register("tare-learner", service.runDuePass);
    return service;
  }),
);
