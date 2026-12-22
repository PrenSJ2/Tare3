/**
 * What the learner keeps between passes: `swarm/reflect.json`, the last pass's record and its log
 * line (`tare/reflect.py`, `tare/learner.py`). The Python rewrites `reflect.json` in place with no
 * lock; here every writer goes through one store, and the file is replaced by rename.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Semaphore from "effect/Semaphore";
import { parseJsonObject } from "@t3tools/tare-library/format";

import { isObject, type Json, pythonJsonIndent, strings, text } from "./text.ts";

export const readIfPresent = Effect.fn("TareLearner.readIfPresent")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(file).pipe(
    Effect.asSome,
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeedNone : Effect.fail(error),
    }),
  );
});

/** A directory's entries, none when it is missing or is not a directory. */
export const listDirectory = Effect.fn("TareLearner.listDirectory")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readDirectory(directory).pipe(
    Effect.map((names) => names.toSorted()),
    Effect.orElseSucceed((): string[] => []),
  );
});

/** Write beside the file, then rename over it: a reader never sees half a file. */
export const replaceFile = Effect.fn("TareLearner.replaceFile")(function* (
  file: string,
  content: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  const scratch = `${file}.tare3.tmp`;
  yield* fs.writeFileString(scratch, content);
  yield* fs.rename(scratch, file);
});

/**
 * Create `file`, never replacing one: false when it is already there. The learner writes into
 * folders Claude Code and the developer write into too, and what they wrote stays.
 */
export const writeNew = Effect.fn("TareLearner.writeNew")(function* (
  file: string,
  content: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  return yield* fs.writeFileString(file, content, { flag: "wx" }).pipe(
    Effect.as(true),
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "AlreadyExists" ? Effect.succeed(false) : Effect.fail(error),
    }),
  );
});

export interface ReflectStore {
  /** The state on disk now; `{}` when the file is missing or is not a JSON object. */
  readonly read: Effect.Effect<Json, PlatformError.PlatformError, FileSystem.FileSystem>;
  /** Load, change and save as one step. Nothing is saved when `change` fails. */
  readonly modify: <A, E, R>(
    change: (state: Json) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | PlatformError.PlatformError, R | FileSystem.FileSystem | Path.Path>;
}

export const makeReflectStore = Effect.fn("TareLearner.makeReflectStore")(function* (
  claudeHome: string,
) {
  const path = yield* Path.Path;
  const file = path.join(claudeHome, "swarm", "reflect.json");
  const writer = yield* Semaphore.make(1);
  const read = readIfPresent(file).pipe(
    Effect.map((content) => parseJsonObject(Option.getOrElse(content, () => "")) ?? {}),
  );
  const store: ReflectStore = {
    read,
    modify: (change) =>
      writer.withPermits(1)(
        Effect.gen(function* () {
          const state = yield* read;
          const result = yield* change(state);
          yield* replaceFile(file, pythonJsonIndent(state));
          return result;
        }),
      ),
  };
  return store;
});

/** `state.setdefault(key, {})`. */
export const objectAt = (state: Json, key: string) => {
  const current = state[key];
  if (isObject(current)) return current;
  const created: Json = {};
  state[key] = created;
  return created;
};

/** `state.setdefault(key, [])`. */
export const listAt = (state: Json, key: string) => {
  const current = state[key];
  if (Array.isArray(current)) return current as unknown[];
  const created: unknown[] = [];
  state[key] = created;
  return created;
};

/** What a pass's capability rebuild reports: `learner._build`. */
export interface BuildCounts {
  readonly transcripts: number;
  readonly invocations: number;
  readonly tagged: number;
  readonly tag_failed: number;
}

/** One pass, as `learner.Pass` writes it to `learn-last-run.json`: these keys, in this order. */
export interface PassRecord {
  started: string;
  finished: string;
  ok: boolean;
  build: Json;
  projects: string[];
  findings: string[];
  personas: string[];
  memories: string[];
  drafts: string[];
  held: string[];
  disputed: string[];
  reflected: number;
  lessons: number;
  repaired: number;
  errors: string[];
}

export const emptyRecord = (started: string): PassRecord => ({
  started,
  finished: "",
  ok: true,
  build: {},
  projects: [],
  findings: [],
  personas: [],
  memories: [],
  drafts: [],
  held: [],
  disputed: [],
  reflected: 0,
  lessons: 0,
  repaired: 0,
  errors: [],
});

const count = (value: unknown) => (typeof value === "number" ? value : 0);

const shown = (value: unknown, missing: string) =>
  typeof value === "number" || typeof value === "string" ? String(value) : missing;

/** A record from the keys it has: one written by an older pass holds fewer. */
const readRecord = (raw: Json): PassRecord => ({
  started: text(raw.started),
  finished: text(raw.finished),
  ok: raw.ok !== false,
  build: isObject(raw.build) ? raw.build : {},
  projects: strings(raw.projects),
  findings: strings(raw.findings),
  personas: strings(raw.personas),
  memories: strings(raw.memories),
  drafts: strings(raw.drafts),
  held: strings(raw.held),
  disputed: strings(raw.disputed),
  reflected: count(raw.reflected),
  lessons: count(raw.lessons),
  repaired: count(raw.repaired),
  errors: strings(raw.errors),
});

const recordPath = Effect.fn("TareLearner.recordPath")(function* (claudeHome: string) {
  return (yield* Path.Path).join(claudeHome, "swarm", "learn-last-run.json");
});

/** `learner.last_pass`: none when no pass has been recorded, or the record cannot be read. */
export const lastPass = Effect.fn("TareLearner.lastPass")(function* (claudeHome: string) {
  const content = yield* readIfPresent(yield* recordPath(claudeHome)).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  return content.pipe(Option.flatMapNullishOr(parseJsonObject), Option.map(readRecord));
});

/** `Pass.summary`: the line the log, the status and the clients all show. */
export const summary = (record: PassRecord) => {
  const { build } = record;
  const parts = [
    `mined ${shown(build.invocations, "?")} invocations from ${shown(build.transcripts, "?")} transcripts`,
    `tagged ${shown(build.tagged, "0")} new`,
    `${record.findings.length} new finding(s)`,
    `${record.personas.length} persona(s) rebuilt`,
    `read ${record.reflected} session(s): ${record.memories.length} memory(ies), ` +
      `${record.drafts.length} skill draft(s), ${record.lessons} lesson(s) to review`,
  ];
  if (record.held.length) parts.push(`${record.held.length} draft(s) held by the gate`);
  if (record.disputed.length) {
    parts.push(`${record.disputed.length} injected entry(ies) disputed after a correction`);
  }
  if (record.repaired) parts.push(`${record.repaired} memory index line(s) repaired`);
  const errors = record.errors.length ? `; ${record.errors.length} error(s)` : "";
  return parts.join(", ") + errors;
};

/** `learner.run`'s record and log line. */
export const writePass = Effect.fn("TareLearner.writePass")(function* (
  claudeHome: string,
  record: PassRecord,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* replaceFile(yield* recordPath(claudeHome), pythonJsonIndent(record));
  yield* fs.writeFileString(
    path.join(claudeHome, "swarm", "learn.log"),
    `${record.started} ${record.ok ? "ok" : "ERRORS"} ${summary(record)}\n`,
    { flag: "a" },
  );
});
