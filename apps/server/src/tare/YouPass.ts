/**
 * The seam between the You page's wire and the pass that learns the developer's traits across
 * every project. `TareYou` asks only this; the pass is whichever layer provides it.
 */
import { tareTraitExcerpt, type TareYouStatus } from "@t3tools/contracts/tare/you";
import { MEMORY_SIGHTINGS } from "@t3tools/tare-library/autoKeep";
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

import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ServerConfig from "../config.ts";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { withoutParentSpan } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  mainCheckoutFolder,
  underWorktree,
  USAGE_FOLDERS_CACHE_FILE_NAME,
  withoutNestedWorktree,
} from "../usage/usageFolders.ts";
import * as UsageWorktrees from "../usage/UsageWorktrees.ts";
import { managedWorktreesDirectories } from "../worktreesDirectory.ts";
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
const PYTHON_FORCED =
  "tare's own passes are off: TARE3_PYTHON_HOOKS=1 leaves every job to the Python tare";

/** What outlives a worktree's folder: git can place a worktree only while it is on disk. */
export interface RememberedWorktrees {
  /** Worktrees the app made for its threads, to the project folder each belongs to. */
  readonly worktrees: ReadonlyMap<string, string>;
  /** Worktree folders the usage scan saw while they stood, to their main checkout. */
  readonly checkouts: ReadonlyMap<string, string>;
  /** The folders the app makes worktrees in, as `<folder>/<repository name>/<branch>`. */
  readonly managedRoots: ReadonlyArray<string>;
}

const NOTHING_REMEMBERED: RememberedWorktrees = {
  worktrees: new Map(),
  checkouts: new Map(),
  managedRoots: [],
};

const SavedCheckouts = Schema.fromJsonString(
  Schema.Struct({ checkouts: Schema.Record(Schema.String, Schema.String) }),
);
const decodeSavedCheckouts = Schema.decodeUnknownEffect(SavedCheckouts);

/** What this server remembers of worktrees. Each part that cannot be read is left empty. */
export const rememberedWorktrees = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const home = yield* HostProcess.HomeDirectory;
  const appWorktrees = yield* Effect.serviceOption(UsageWorktrees.UsageWorktrees);
  return Effect.gen(function* () {
    const worktrees = Option.isSome(appWorktrees)
      ? yield* appWorktrees.value.projectFolders
      : NOTHING_REMEMBERED.worktrees;
    const saved = yield* fs
      .readFileString(path.join(config.stateDir, USAGE_FOLDERS_CACHE_FILE_NAME))
      .pipe(Effect.flatMap(decodeSavedCheckouts), Effect.option);
    const directories = yield* settings.getSettings.pipe(
      Effect.orElseSucceed(() => ({ worktreesDirectory: "", previousWorktreesDirectories: [] })),
    );
    return {
      worktrees,
      checkouts: new Map(Option.isSome(saved) ? Object.entries(saved.value.checkouts) : []),
      managedRoots: managedWorktreesDirectories(directories, config.worktreesDir, path, home),
    } satisfies RememberedWorktrees;
  });
});

/**
 * Places a session's folder in its repository, for the passes that read sessions. `refresh` reads
 * what the app remembers of worktrees, once a pass: every session is placed against one record.
 */
export const makeRepositoryOf = Effect.fn("YouPass.makeRepositoryOf")(function* (
  source?: Effect.Effect<RememberedWorktrees>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const exists = (target: string) => fs.exists(target).pipe(Effect.orElseSucceed(() => false));
  const repositoryRoot = Effect.fn("YouPass.repositoryRoot")(function* (folder: string) {
    for (let dir = folder; ; dir = path.dirname(dir)) {
      if (yield* exists(path.join(dir, ".git"))) return Option.some(dir);
      if (path.dirname(dir) === dir) return Option.none<string>();
    }
  });
  const remembered = yield* Ref.make(NOTHING_REMEMBERED);

  /**
   * The repository a session ran in: a worktree's main checkout, a subfolder's root. A removed
   * worktree is placed by what the app remembers of it, and by nothing else: named after its own
   * folder it would pass for a second project.
   */
  const repositoryOf: You.RepositoryOf = Effect.fn("YouPass.repositoryOf")(function* (cwd) {
    const { worktrees, checkouts, managedRoots } = yield* Ref.get(remembered);
    const outer = withoutNestedWorktree(cwd);
    const known =
      underWorktree(cwd, worktrees, path) ??
      underWorktree(cwd, checkouts, path) ??
      underWorktree(outer, checkouts, path);
    if (known !== undefined) {
      return Option.some(Option.getOrElse(yield* repositoryRoot(known), () => known));
    }
    const main = yield* Effect.promise(() => mainCheckoutFolder(outer, path));
    if (main === null) {
      // The app's own worktrees sit at `<folder>/<repository name>/<branch>`.
      for (const managed of managedRoots) {
        const relative = path.relative(managed, cwd);
        const [repository, branch] = relative.split(path.sep);
        if (repository && branch && repository !== ".." && !path.isAbsolute(relative)) {
          return Option.some(path.join(managed, repository));
        }
      }
    }
    const root = yield* repositoryRoot(main ?? outer);
    if (Option.isSome(root)) return root;
    return (yield* exists(cwd)) ? Option.some(outer) : Option.none();
  });

  return {
    repositoryOf,
    refresh:
      source === undefined
        ? Effect.void
        : Effect.flatMap(source, (found) => Ref.set(remembered, found)),
  };
});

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
 * Python tare's timer: the Python has no such pass, and writes none of its files. Only the switch
 * that hands every job to the Python stops it.
 */
export const make = Effect.fn("YouPass.make")(function* (options: {
  readonly claudeHome: string;
  /** `TARE3_PYTHON_HOOKS=1`: no pass runs, on schedule or when asked. */
  readonly pythonHooksForced?: boolean;
  readonly remembered?: Effect.Effect<RememberedWorktrees>;
}) {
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

  const { repositoryOf, refresh: refreshRemembered } = yield* makeRepositoryOf(options.remembered);

  const known: You.KnownTraits = Effect.gen(function* () {
    const { preferences } = yield* memory.entries;
    const proposals = yield* store.allProposals;
    return [
      ...preferences
        .filter(({ item }) => item.scope === "universal" && item.supersededBy === null)
        .map(({ item }) => item.summary || item.body),
      ...proposals
        .filter((p) => p.kind === "preference" && p.status === "rejected")
        .map((p) => p.text),
      // One still short of its sightings is not known yet: found again, it gains them.
      ...store
        .pendingCards(proposals)
        .filter((p) => p.kind === "preference" && p.sources.length >= MEMORY_SIGHTINGS)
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
          // Every session it was typed in is a sighting: what lets tare keep it unasked.
          sources: trait.evidence.map((cited) => cited.session),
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
    yield* refreshRemembered;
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
    if (options.pythonHooksForced) return;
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
        error: options.pythonHooksForced ? PYTHON_FORCED : (last?.error ?? null),
        // Known only by asking: a pass that got no answer at all says there is none.
        modelAvailable: last?.answered ?? true,
      };
    }),
    runNow: Effect.gen(function* () {
      if (options.pythonHooksForced) return;
      if (yield* begin) yield* pass.pipe(withoutParentSpan, Effect.forkIn(scope));
    }),
  });
  return { service, runDuePass };
});

export const layer = Layer.effect(
  YouPass,
  Effect.gen(function* () {
    const { service, runDuePass } = yield* make({
      claudeHome: yield* TareEngine.tareHome,
      pythonHooksForced: yield* TareEngine.pythonHooksForced,
      remembered: yield* rememberedWorktrees,
    });
    yield* (yield* Scheduler.Scheduler).register("tare-you", runDuePass);
    return service;
  }),
);
