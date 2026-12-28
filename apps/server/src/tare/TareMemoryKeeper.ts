/**
 * Keeps what enough conversations have raised (`TareLibrary.keepRepeated`), with nobody asked. It
 * reads only the proposal journal, so it does not matter who wrote there: an agent's tool, this
 * server's learner or the Python tare's. It looks again whenever the journal has grown, which is
 * also why it stands down for nothing: a home the Python learns in still gets its proposals kept.
 */
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as Scheduler from "../scheduling/Scheduler.ts";
import * as PassClaim from "./passClaim.ts";
import * as TareMemoryRoots from "./TareMemoryRoots.ts";

const CLAIM_FILE = "keep.tare3.claim";
const CLAIM_STALE_MS = 10 * 60_000;

export const make = Effect.fn("TareMemoryKeeper.make")(function* (options: {
  /** Bring the repositories' copies into step with what was just kept. */
  readonly syncRepos: Effect.Effect<void>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const library = yield* TareLibrary.TareLibrary;
  const store = yield* TareLibrary.TareLibraryStore;
  // Two servers on one home would both write the entry, and both record the decision.
  const claim = yield* PassClaim.make({
    file: path.join(store.home, "swarm", CLAIM_FILE),
    staleMs: CLAIM_STALE_MS,
  });
  // The journal is only ever appended to, so its size is what says something was proposed.
  const journalSize = fs.stat(store.journalPath).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => 0),
  );
  let sweptAt = 0;

  /** The scheduler's tick: one `stat` while nothing has been proposed since the last look. */
  const runDue = Effect.gen(function* () {
    const size = yield* journalSize;
    if (size === sweptAt) return;
    // Another server on this home is at it; this one looks again on its next tick.
    if (!(yield* claim.take)) return;
    const kept = yield* library.keepRepeated.pipe(
      Effect.catch((error) =>
        Effect.logWarning("tare could not keep repeated proposals", { error }).pipe(
          Effect.as([] as ReadonlyArray<string>),
        ),
      ),
      Effect.ensuring(claim.release),
    );
    sweptAt = size;
    if (kept.length === 0) return;
    yield* Effect.logInfo("tare kept proposals seen often enough", { kept: kept.length });
    yield* options.syncRepos;
  }).pipe(Effect.withSpan("TareMemoryKeeper.runDue"));

  return { runDue };
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const roots = yield* TareMemoryRoots.TareMemoryRoots;
    const { runDue } = yield* make({ syncRepos: roots.syncRepos() });
    yield* (yield* Scheduler.Scheduler).register("tare-memory-keeper", runDue);
  }),
);
