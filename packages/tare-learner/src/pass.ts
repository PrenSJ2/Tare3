/**
 * One learn pass (`learner.run_once`): rebuild what is used, harvest fix commits and refresh the
 * profile in each project worked in since the last pass, then read the conversations that went
 * quiet. Each part is caught on its own: a harvest that fails in one repository must not stop the
 * next one, or the memory indexes being repaired.
 */
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { utcIsoSeconds } from "@t3tools/tare-library/format";

import { harvest } from "./harvest.ts";
import { repairIndexes } from "./memoryIndex.ts";
import { buildPersona, profilePath } from "./persona.ts";
import type {
  Ask,
  Known,
  LearnerProject,
  Propose,
  RebuildCapabilities,
  Recall,
  RepositoryOf,
} from "./ports.ts";
import { reflect } from "./reflect.ts";
import { emptyRecord, lastPass, type PassRecord, type ReflectStore } from "./state.ts";
import { failureText, parseTime } from "./text.ts";

const DAY_MS = 24 * 60 * 60_000;
/** How far back a first pass looks, with no earlier pass to measure from. */
const FIRST_WINDOW_MS = 14 * DAY_MS;
const HARVEST_PER_PROJECT = 5;
const PERSONA_MAX_AGE_MS = 3 * DAY_MS;
/** Most recently active first: a pass is a background job, not an audit of every repository. */
const MAX_PROJECTS = 8;

export interface PassInput {
  readonly ask: Ask;
  readonly propose: Propose;
  readonly known: Known;
  readonly recall: Recall;
  readonly rebuildCapabilities: RebuildCapabilities;
  /** Every project conversations ran in, most recently active first. */
  readonly projects: Effect.Effect<ReadonlyArray<LearnerProject>>;
  /**
   * False when there is no model to ask. Nothing is harvested and no session is read, so none is
   * marked as read; profiles and memory indexes are still kept up.
   */
  readonly modelAvailable?: boolean;
  /** The repository a session's folder belongs to, which names its project. */
  readonly repositoryOf?: RepositoryOf;
}

/** Run one part, turning any failure but an interruption into a line of the record. */
const part = <A, E, R>(errors: string[], label: string, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.asSome,
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.sync(() => {
            errors.push(`${label}: ${failureText(Cause.squash(cause))}`);
            return Option.none<A>();
          }),
    ),
  );

const personaStale = Effect.fn("TareLearner.personaStale")(function* (
  claudeHome: string,
  repo: string,
  nowMs: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const info = yield* fs.stat(yield* profilePath(claudeHome, repo)).pipe(Effect.option);
  if (Option.isNone(info)) return true;
  const mtimeMs = Option.match(info.value.mtime, { onNone: () => 0, onSome: (at) => at.getTime() });
  return nowMs - mtimeMs > PERSONA_MAX_AGE_MS;
});

export const runOnce = Effect.fn("TareLearner.runOnce")(function* (
  claudeHome: string,
  store: ReflectStore,
  input: PassInput,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const nowMs = yield* Clock.currentTimeMillis;
  const record: PassRecord = emptyRecord(utcIsoSeconds(nowMs));
  const { errors } = record;
  const modelAvailable = input.modelAvailable ?? true;
  // The last pass's start, whether or not that pass went well.
  const previous = yield* lastPass(claudeHome);
  const sinceMs =
    Option.getOrNull(Option.map(previous, (last) => parseTime(last.started))) ??
    nowMs - FIRST_WINDOW_MS;

  const built = yield* part(errors, "build", input.rebuildCapabilities);
  if (Option.isSome(built)) {
    const { transcripts, invocations, tagged, tag_failed } = built.value;
    record.build = { transcripts, invocations, tagged, tag_failed };
  }

  // A folder of repositories that is not itself one is never harvested.
  const active: LearnerProject[] = [];
  for (const project of yield* input.projects) {
    if (active.length >= MAX_PROJECTS) break;
    if (project.lastActiveMs < sinceMs) continue;
    if (yield* fs.exists(path.join(project.path, ".git"))) active.push(project);
  }

  for (const project of active) {
    record.projects.push(project.name);
    if (modelAvailable) {
      const harvested = yield* part(
        errors,
        `harvest ${project.name}`,
        harvest({
          claudeHome,
          repo: project.path,
          since: utcIsoSeconds(sinceMs),
          limit: HARVEST_PER_PROJECT,
          ask: input.ask,
          recall: input.recall,
          propose: input.propose,
          known: input.known,
        }),
      );
      for (const found of Option.getOrElse(harvested, () => [])) {
        if (!found.skipped) record.findings.push(found.name);
      }
    }
    yield* part(
      errors,
      `persona ${project.name}`,
      Effect.gen(function* () {
        if (!(yield* personaStale(claudeHome, project.path, nowMs))) return;
        yield* buildPersona({ claudeHome, repo: project.path, ask: input.ask, modelAvailable });
        record.personas.push(project.name);
      }),
    );
  }

  // Conversations: corrections, causes and procedures the commits never saw.
  yield* part(
    errors,
    "reflect",
    Effect.gen(function* () {
      if (!modelAvailable) {
        record.repaired = yield* repairIndexes(claudeHome);
        return;
      }
      const got = yield* reflect({
        claudeHome,
        store,
        // Not the last pass's start, as the Python has it: a session still going then, or one
        // the cap held back, is older than that start and would never be read. What was read
        // is already kept by size, so looking back the whole window reads nothing twice.
        sinceMs: Math.min(sinceMs, nowMs - FIRST_WINDOW_MS),
        ask: input.ask,
        propose: input.propose,
        known: input.known,
        ...(input.repositoryOf === undefined ? {} : { repositoryOf: input.repositoryOf }),
      });
      record.reflected = got.sessions;
      record.memories = got.memories;
      record.findings.push(...got.findings);
      record.drafts = got.drafts;
      record.lessons = got.lessons;
      record.repaired = got.repaired;
      record.held = got.held;
      record.disputed = got.disputed;
      errors.push(...got.errors.map((error) => `reflect ${error}`));
    }),
  );

  record.ok = !errors.length;
  record.finished = utcIsoSeconds(yield* Clock.currentTimeMillis);
  return record;
});
