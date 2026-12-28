/**
 * tare's learner: the pass that reads how Claude Code was used, and what it leaves afterwards
 * (lessons and skill drafts, saved once enough sessions show them, else waiting for the developer). Node has no `flock`, so this service is the one writer of
 * `reflect.json` and the one runner of passes in its process; the Python's `learn.lock` is not
 * taken, and its timer must not be left installed beside this.
 */
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { utcIsoSeconds } from "@t3tools/tare-library/format";

import {
  acceptDraft,
  draftSightings,
  listDrafts,
  markRejected,
  removeDraft,
  type SkillDraft,
} from "./drafts.ts";
import {
  type Lesson,
  lessonsIn,
  type LessonStatus,
  reproposeLessonIn,
  settleLesson,
} from "./lessons.ts";
import { type Outcome, readOutcomes } from "./outcomes.ts";
import { type PassInput, runOnce } from "./pass.ts";
import {
  emptyRecord,
  lastPass,
  makeReflectStore,
  type PassRecord,
  summary,
  writePass,
} from "./state.ts";
import { failureText } from "./text.ts";

export type {
  AskRequest,
  KnownEntry,
  KnownMemory,
  LearnerProject,
  ProposalRequest,
} from "./ports.ts";
export type { BuildCounts } from "./state.ts";
export type { Lesson, LessonStatus, Outcome, PassInput, PassRecord, SkillDraft };
export { summary };

export class LearnerError extends Schema.TaggedError<LearnerError>()("LearnerError", {
  operation: Schema.String,
  reason: Schema.Literals(["not-found", "invalid", "conflict", "io"]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

const isLearnerError = Schema.is(LearnerError);

export interface LearnerOptions {
  /** The Claude Code config directory: `TARE_HOME` and `SWARM_HOME`, else `~/.claude`. */
  readonly claudeHome: string;
}

export class Learner extends Context.Service<
  Learner,
  {
    /**
     * One pass, recorded in `learn-last-run.json` and `learn.log`. Fails with `conflict` while
     * another is running.
     */
    readonly runPass: (input: PassInput) => Effect.Effect<PassRecord, LearnerError>;
    readonly running: Effect.Effect<boolean>;
    readonly lastPass: Effect.Effect<Option.Option<PassRecord>>;
    /** Lessons in the order they were proposed, each keeping its number once settled. */
    readonly lessons: (
      status: LessonStatus | "all",
    ) => Effect.Effect<ReadonlyArray<Lesson>, LearnerError>;
    /**
     * The developer's own call on a waiting lesson, however few sessions have said it. Accepting
     * adds the rule to the global `CLAUDE.md`; rejecting keeps it from coming back.
     */
    readonly settleLesson: (number: number, accept: boolean) => Effect.Effect<Lesson, LearnerError>;
    /** Undo a rejection: the lesson waits for the developer again. */
    readonly reproposeLesson: (number: number) => Effect.Effect<Lesson, LearnerError>;
    readonly drafts: Effect.Effect<ReadonlyArray<SkillDraft>, LearnerError>;
    readonly draft: (name: string) => Effect.Effect<SkillDraft, LearnerError>;
    /** Install the draft under `skills/`, returning where. */
    readonly acceptDraft: (name: string) => Effect.Effect<string, LearnerError>;
    /** Drop the draft; its procedure is never drafted again. */
    readonly rejectDraft: (name: string) => Effect.Effect<void, LearnerError>;
    readonly outcomes: Effect.Effect<ReadonlyArray<Outcome>, LearnerError>;
  }
>()("@t3tools/tare-learner/Learner") {}

const DRAFT_NAME = /^[a-z0-9][a-z0-9-]{0,80}$/;

export const make = Effect.fn("TareLearner.make")(function* (options: LearnerOptions) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { claudeHome } = options;
  const store = yield* makeReflectStore(claudeHome);
  const running = yield* Ref.make(false);

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const files = <A>(
    operation: string,
    effect: Effect.Effect<
      A,
      LearnerError | PlatformError.PlatformError,
      FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
    >,
  ) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.mapError((error) =>
        isLearnerError(error)
          ? error
          : new LearnerError({
              operation,
              reason: "io",
              detail: "The learner's files could not be read or written.",
              cause: error,
            }),
      ),
    );

  const draftName = (operation: string, name: string) =>
    DRAFT_NAME.test(name)
      ? Effect.void
      : Effect.fail(
          new LearnerError({
            operation,
            reason: "invalid",
            detail: `${name} is not a draft's name.`,
          }),
        );

  const noDraft = (operation: string, name: string) =>
    new LearnerError({ operation, reason: "not-found", detail: `no draft named ${name}` });

  return Learner.of({
    runPass: Effect.fn("TareLearner.runPass")(
      function* (input: PassInput) {
        return yield* Effect.acquireUseRelease(
          Ref.getAndSet(running, true),
          Effect.fnUntraced(function* (busy) {
            if (busy) {
              return yield* new LearnerError({
                operation: "runPass",
                reason: "conflict",
                detail: "a learn pass is already running",
              });
            }
            const started = utcIsoSeconds(yield* Clock.currentTimeMillis);
            // A pass that dies still says so in its record.
            const record = yield* runOnce(claudeHome, store, input).pipe(
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.interrupt
                  : Effect.succeed<PassRecord>({
                      ...emptyRecord(started),
                      ok: false,
                      errors: [failureText(Cause.squash(cause))],
                    }),
              ),
            );
            yield* writePass(claudeHome, record);
            return record;
          }),
          (busy) => (busy ? Effect.void : Ref.set(running, false)),
        );
      },
      (effect) => files("runPass", effect),
    ),

    running: Ref.get(running),

    lastPass: lastPass(claudeHome).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    ),

    lessons: Effect.fn("TareLearner.lessons")(function* (status: LessonStatus | "all") {
      const state = yield* files("lessons", store.read);
      return lessonsIn(state).filter((lesson) => status === "all" || lesson.status === status);
    }),

    settleLesson: Effect.fn("TareLearner.settleLesson")(
      function* (number: number, accept: boolean) {
        return yield* store.modify(
          Effect.fnUntraced(function* (state) {
            const lesson = yield* settleLesson(claudeHome, state, number, accept);
            if (!lesson) {
              return yield* new LearnerError({
                operation: "settleLesson",
                reason: "not-found",
                detail: `no proposed lesson #${number}`,
              });
            }
            return lesson;
          }),
        );
      },
      (effect) => files("settleLesson", effect),
    ),

    reproposeLesson: Effect.fn("TareLearner.reproposeLesson")(
      function* (number: number) {
        return yield* store.modify(
          Effect.fnUntraced(function* (state) {
            const lesson = reproposeLessonIn(state, number);
            if (!lesson) {
              return yield* new LearnerError({
                operation: "reproposeLesson",
                reason: "not-found",
                detail: `no rejected lesson #${number}`,
              });
            }
            return lesson;
          }),
        );
      },
      (effect) => files("reproposeLesson", effect),
    ),

    drafts: files(
      "drafts",
      Effect.gen(function* () {
        const state = yield* store.read;
        return (yield* listDrafts(claudeHome)).map((draft) => ({
          ...draft,
          ...draftSightings(state, draft.name),
        }));
      }),
    ),

    draft: Effect.fn("TareLearner.draft")(function* (name: string) {
      yield* draftName("draft", name);
      const found = (yield* files("draft", listDrafts(claudeHome))).find(
        (draft) => draft.name === name,
      );
      return found ?? (yield* noDraft("draft", name));
    }),

    acceptDraft: Effect.fn("TareLearner.acceptDraft")(function* (name: string) {
      yield* draftName("acceptDraft", name);
      const moved = yield* files("acceptDraft", acceptDraft(claudeHome, name));
      if (moved.status === "missing") return yield* noDraft("acceptDraft", name);
      if (moved.status === "installed") {
        return yield* new LearnerError({
          operation: "acceptDraft",
          reason: "conflict",
          detail: `a skill named ${name} is already installed: ${moved.path}`,
        });
      }
      return moved.path;
    }),

    rejectDraft: Effect.fn("TareLearner.rejectDraft")(function* (name: string) {
      yield* draftName("rejectDraft", name);
      yield* files(
        "rejectDraft",
        store.modify(
          Effect.fnUntraced(function* (state) {
            // Failing here leaves `reflect.json` as it was: there is nothing to record.
            if (!(yield* removeDraft(claudeHome, name))) return yield* noDraft("rejectDraft", name);
            markRejected(state, name);
          }),
        ),
      );
    }),

    outcomes: files("outcomes", readOutcomes(claudeHome)),
  });
});

export const layer = (options: LearnerOptions) => Layer.effect(Learner, make(options));
