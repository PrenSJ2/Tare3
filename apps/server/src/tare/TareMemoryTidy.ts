/**
 * Once a day, merges saved memory that says the same thing twice (`TareLibrary.tidy`). With memory
 * saving itself nobody reads each entry as it goes in, so this is what keeps duplicates from
 * piling up. It asks no model and only ever archives: every entry it retires is in the Library's
 * Archived filter with the reason, and Restore brings it back.
 */
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import { DAY_MS } from "@t3tools/tare-library/tidy";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as Scheduler from "../scheduling/Scheduler.ts";
import * as PassClaim from "./passClaim.ts";
import * as TareMemoryRoots from "./TareMemoryRoots.ts";

const CLAIM_FILE = "tidy.tare3.claim";
const CLAIM_STALE_MS = 10 * 60_000;
const STATE_FILE = "tidy.tare3.json";

const TidyState = Schema.fromJsonString(Schema.Struct({ at: Schema.Number }));
const decodeState = Schema.decodeEffect(TidyState);
const encodeState = Schema.encodeEffect(TidyState);

export const make = Effect.fn("TareMemoryTidy.make")(function* (options: {
  /** Take the archived entries out of the repositories' copies. */
  readonly syncRepos: Effect.Effect<void>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const library = yield* TareLibrary.TareLibrary;
  const store = yield* TareLibrary.TareLibraryStore;
  // Two servers on one home would both archive the entry, and both record it.
  const claim = yield* PassClaim.make({
    file: path.join(store.home, "swarm", CLAIM_FILE),
    staleMs: CLAIM_STALE_MS,
  });
  // On disk, so a restart or the other server on this home does not run the day's pass again.
  const stateFile = path.join(store.tareDir, STATE_FILE);
  const lastRunAt = fs.readFileString(stateFile).pipe(
    Effect.flatMap(decodeState),
    Effect.map((state) => state.at),
    Effect.orElseSucceed(() => 0),
  );
  let nextLookAt = 0;

  /** The scheduler's tick: a comparison until a day has passed since the last look. */
  const runDue = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (now < nextLookAt) return;
    // Another server on this home is at it; this one looks again on its next tick.
    if (!(yield* claim.take)) return;
    const merges = yield* Effect.gen(function* () {
      const last = yield* lastRunAt;
      if (now - last < DAY_MS) {
        nextLookAt = last + DAY_MS;
        return [];
      }
      nextLookAt = now + DAY_MS;
      // Written first: a pass that fails is tried again tomorrow, not every five seconds.
      yield* fs.makeDirectory(store.tareDir, { recursive: true });
      yield* fs.writeFileString(stateFile, yield* encodeState({ at: now }));
      return yield* library.tidy;
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning("tare could not tidy its memory", { error }).pipe(Effect.as([])),
      ),
      Effect.ensuring(claim.release),
    );
    if (merges.length === 0) return;
    yield* Effect.logInfo("tare tidied its memory", {
      archived: merges.length,
      merged: merges.map(({ keep, drop }) => `${drop.name} into ${keep.name}`).join(", "),
    });
    yield* options.syncRepos;
  }).pipe(Effect.withSpan("TareMemoryTidy.runDue"));

  return { runDue };
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const roots = yield* TareMemoryRoots.TareMemoryRoots;
    const { runDue } = yield* make({ syncRepos: roots.syncRepos() });
    yield* (yield* Scheduler.Scheduler).register("tare-memory-tidy", runDue);
  }),
);
