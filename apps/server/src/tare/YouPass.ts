/**
 * The seam between the You page's wire and the pass that learns the developer's traits across
 * every project. `TareYou` asks only this; the pass is whichever layer provides it.
 */
import { tareTraitExcerpt, type TareYouStatus } from "@t3tools/contracts";
import { YOU_PROMPT_SIGNATURE } from "@t3tools/tare-library/promptSignatures";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as You from "@t3tools/tare-learner/you";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { withoutParentSpan } from "../serverActivation.ts";
import { mainCheckoutFolder, withoutNestedWorktree } from "../usage/usageFolders.ts";
import * as PassClaim from "./passClaim.ts";
import * as TareEngine from "./TareEngine.ts";
import * as TareModel from "./TareModel.ts";

export class YouPass extends Context.Service<
  YouPass,
  {
    readonly status: Effect.Effect<TareYouStatus>;
    /** Start a pass and return without waiting for it. Does nothing while one is running. */
    readonly runNow: Effect.Effect<void>;
  }
>()("t3/tare/YouPass") {}

/** No pass at all: it has never run and asking for one does nothing. */
export const layerNeverRun = Layer.succeed(
  YouPass,
  YouPass.of({
    status: Effect.succeed({
      running: false,
      lastRunAt: null,
      sessionsRead: 0,
      proposed: 0,
      error: null,
      modelAvailable: false,
    }),
    runNow: Effect.void,
  }),
);

const EVERY_MS = 120 * 60_000;
/** A server that has just started has other work first. */
const AFTER_START_MS = 5 * 60_000;
const CLAIM_FILE = "you.tare3.claim";
const CLAIM_STALE_MS = 60 * 60_000;
const CLAIM_RETRY_MS = 10 * 60_000;
const ASK_TIMEOUT = "240 seconds";

const Quote = Schema.Struct({ project: Schema.String, quote: Schema.String });
const TraitsReply = Schema.Struct({
  traits: Schema.Array(
    Schema.Struct({ kind: Schema.String, text: Schema.String, evidence: Schema.Array(Quote) }),
  ),
  leads: Schema.Array(
    Schema.Struct({
      kind: Schema.String,
      text: Schema.String,
      project: Schema.String,
      quote: Schema.String,
    }),
  ),
});
const encodeTraitsReply = Schema.encodeEffect(Schema.fromJsonString(TraitsReply));

/**
 * The pass on Tare3's own schedule. It is not the learner's pass and does not stand down for the
 * Python tare's timer: the Python has no such pass, and writes none of its files.
 */
export const make = Effect.fn("YouPass.make")(function* (options: { readonly claudeHome: string }) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const model = yield* TareModel.TareModel;
  const memory = yield* TareMemory.TareMemory;
  const store = yield* TareLibrary.TareLibraryStore;
  const scope = yield* Effect.scope;
  const { claudeHome } = options;
  const startedAtMs = yield* Clock.currentTimeMillis;
  const busy = yield* Ref.make(false);
  // A pass that could not write its state must not be tried again on every tick.
  const lastAttemptMs = yield* Ref.make(0);
  const due = DueHint.make();
  const claim = yield* PassClaim.make({
    file: path.join(claudeHome, "swarm", CLAIM_FILE),
    staleMs: CLAIM_STALE_MS,
  });
  const provided = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
  const lastRun = provided(You.readYouState(claudeHome)).pipe(Effect.map((state) => state.last));

  /** The repository a session ran in: a worktree's main checkout, a subfolder's root. */
  const repositoryOf: You.RepositoryOf = Effect.fn("YouPass.repositoryOf")(function* (cwd) {
    const outer = withoutNestedWorktree(cwd);
    const main = (yield* Effect.promise(() => mainCheckoutFolder(outer, path))) ?? outer;
    let dir = main;
    for (;;) {
      if (yield* fs.exists(path.join(dir, ".git")).pipe(Effect.orElseSucceed(() => false))) {
        return dir;
      }
      const parent = path.dirname(dir);
      if (parent === dir) return main;
      dir = parent;
    }
  });

  const known: You.KnownTraits = Effect.gen(function* () {
    const { preferences } = yield* memory.entries;
    const proposals = yield* store.allProposals;
    return [
      ...preferences
        .filter(({ item }) => item.scope === "universal" && item.supersededBy === null)
        .map(({ item }) => item.summary || item.body),
      ...proposals
        .filter((p) => p.kind === "preference" && p.status !== "accepted")
        .map((p) => p.text),
    ];
  }).pipe(Effect.orDie);

  const input: You.YouPassInput = {
    claudeHome,
    repositoryOf,
    known,
    ask: Effect.fn("YouPass.ask")(function* (prompt) {
      const reply = yield* model.ask({
        signature: YOU_PROMPT_SIGNATURE,
        prompt,
        schema: TraitsReply,
        cwd: claudeHome,
        timeout: ASK_TIMEOUT,
      });
      if (Option.isNone(reply)) return Option.none<string>();
      return Option.some(yield* encodeTraitsReply(reply.value).pipe(Effect.orDie));
    }),
    propose: (trait) =>
      memory
        .propose({
          kind: "preference",
          trait: trait.kind,
          text: trait.text,
          by: "learner",
          source: trait.evidence[0]?.session ?? "",
          excerpt: tareTraitExcerpt(trait.evidence),
        })
        .pipe(
          Effect.map((proposal) => Option.some(proposal.id)),
          Effect.catch((error) =>
            Effect.logWarning("tare could not file a trait", { error }).pipe(
              Effect.as(Option.none<string>()),
            ),
          ),
        ),
  };

  const begin = Effect.gen(function* () {
    if (yield* Ref.getAndSet(busy, true)) return false;
    if (yield* claim.take) return true;
    yield* Ref.set(busy, false);
    return false;
  });
  const end = claim.release.pipe(
    Effect.andThen(Ref.set(busy, false)),
    Effect.andThen(due.invalidate),
  );

  /** One pass, for whoever `begin` let through. */
  const pass = Effect.gen(function* () {
    yield* Ref.set(lastAttemptMs, yield* Clock.currentTimeMillis);
    const last = yield* provided(You.runYouPass(input));
    yield* Effect.logInfo("tare you pass", last);
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("tare you pass failed", { cause })),
    Effect.ensuring(end),
    Effect.withSpan("YouPass.pass"),
  );

  const nextDueMs = Effect.gen(function* () {
    const last = Math.max(((yield* lastRun)?.startedAt ?? 0) * 1000, yield* Ref.get(lastAttemptMs));
    return Math.max(startedAtMs + AFTER_START_MS, last === 0 ? 0 : last + EVERY_MS);
  });

  const runDuePass = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    if ((yield* due.isIdle(nowMs)) || (yield* Ref.get(busy))) return;
    const version = yield* due.version;
    const dueAt = yield* nextDueMs;
    if (dueAt > nowMs) return yield* due.record(version, dueAt, nowMs);
    // Another server on this home is at it; its state moves the next pass on.
    if (!(yield* begin)) return yield* due.record(version, nowMs + CLAIM_RETRY_MS, nowMs);
    yield* pass;
  });

  const service = YouPass.of({
    status: Effect.gen(function* () {
      const last = yield* lastRun;
      return {
        running: yield* Ref.get(busy),
        lastRunAt: last?.startedAt ?? null,
        sessionsRead: last?.sessionsRead ?? 0,
        proposed: last?.proposed ?? 0,
        error: last?.error ?? null,
        // Known only by asking: a pass that got no answer at all says there is none.
        modelAvailable: last?.answered ?? true,
      };
    }),
    runNow: Effect.gen(function* () {
      if (yield* begin) yield* pass.pipe(withoutParentSpan, Effect.forkIn(scope));
    }),
  });
  return { service, runDuePass };
});

export const layer = Layer.effect(
  YouPass,
  Effect.gen(function* () {
    const { service, runDuePass } = yield* make({ claudeHome: yield* TareEngine.tareHome });
    yield* (yield* Scheduler.Scheduler).register("tare-you", runDuePass);
    return service;
  }),
);
