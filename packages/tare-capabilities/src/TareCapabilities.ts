/**
 * tare's capability graph, built and queried natively: what skills and agents exist, which ones
 * the transcripts show in use, and which one fits a job. It shares `<home>/tare.db` with the
 * Python tare, which may be running beside it.
 */
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Semaphore from "effect/Semaphore";

import * as Activate from "./activate.ts";
import * as Edges from "./edges.ts";
import * as Lookup from "./lookup.ts";
import * as Mine from "./mine.ts";
import * as Scan from "./scan.ts";
import type { SettingsError } from "./settings.ts";
import * as Shelve from "./shelve.ts";
import * as Store from "./store.ts";
import * as Tag from "./tag.ts";
import type { VaultLookupError, VaultManifestError, VaultWriteError } from "./vault.ts";
import type { CapabilityScanError } from "./walk.ts";

export interface TareCapabilitiesOptions {
  /** The Claude Code config directory: `TARE_HOME`, else `~/.claude`, as `paths.claude_home`. */
  readonly claudeHome: string;
}

export interface RebuildResult {
  readonly scanned: {
    /** User and plugin skills together, as `tare scan` reports them. */
    readonly skills: number;
    readonly pluginSkills: number;
    readonly agents: number;
    readonly vaulted: number;
  };
  readonly mined: Mine.MineResult;
  /** Null when the rebuild was given no model to tag with. */
  readonly tagged: Tag.TagResult | null;
  readonly edges: number;
  readonly indexed: number;
}

export interface ShelvePlan {
  readonly items: ReadonlyArray<Shelve.ShelveReport>;
  /** False when nothing is recorded as used, so an apply would be refused. */
  readonly usageEvidence: boolean;
}

type ReadError = Store.CapabilityStoreError | CapabilityScanError | VaultManifestError;
type ChangeError = ReadError | VaultLookupError | VaultWriteError | SettingsError;

export class TareCapabilities extends Context.Service<
  TareCapabilities,
  {
    /**
     * Inventory, usage, tags when `ask` is given, edges, then the search index. Rebuilds run one
     * at a time; a second call waits for the first.
     */
    readonly rebuild: (options?: {
      readonly ask?: Tag.Ask;
      readonly ownPromptSignatures?: ReadonlyArray<string>;
    }) => Effect.Effect<RebuildResult, ReadError>;
    /**
     * Capabilities that fit `query`, shelved ones included, best first. The search is recorded
     * against `cwd`'s project as a `lookup`, or a `miss` when nothing matched. It waits for
     * another program's lock on the graph for `Store.INTERACTIVE_BUSY_TIMEOUT_MS` at most.
     */
    readonly lookup: (input: {
      readonly query: string;
      readonly cwd: string;
      readonly limit?: number;
    }) => Effect.Effect<ReadonlyArray<Lookup.LookupResult>, Store.CapabilityStoreError>;
    /** What the vault holds, for the notice a conversation is given. */
    readonly shelved: Effect.Effect<Lookup.ShelvedSummary, Store.CapabilityStoreError>;
    /** Which of the developer's unused skills and agents a sweep would shelve, and why not the rest. */
    readonly shelvePlan: Effect.Effect<ShelvePlan, ReadError>;
    /**
     * Shelves those of `ids` the plan still calls eligible, so nothing moves that the developer
     * did not see listed, or that came into use since.
     */
    readonly applyShelvePlan: (input: {
      readonly ids: ReadonlyArray<string>;
    }) => Effect.Effect<ShelvePlan, ReadError | Shelve.NoUsageEvidenceError>;
    /** Puts one skill or agent of the developer's own away, by graph id or name. */
    readonly shelve: (input: {
      readonly name: string;
    }) => Effect.Effect<Activate.ChangeResult, ChangeError>;
    /**
     * Brings a shelved skill or agent back, or switches a disabled plugin on again. Bringing back
     * a shelved one is recorded against `cwd`'s project: that shelving decision was wrong. With
     * `plugins: false` a disabled plugin is left off and `settings.json` is not touched.
     */
    readonly activate: (input: {
      readonly name: string;
      readonly cwd: string;
      readonly plugins?: boolean;
    }) => Effect.Effect<Activate.ChangeResult, ChangeError>;
  }
>()("@t3tools/tare-capabilities/TareCapabilities") {}

export const make = Effect.fn("TareCapabilities.make")(function* (
  options: TareCapabilitiesOptions,
) {
  const platform = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
  >();
  const home = options.claudeHome;
  const rebuilds = yield* Semaphore.make(1);
  // Everything that moves a file or rewrites the inventory. A rebuild lets go of it while it
  // waits on the model, so a click on Shelve never queues behind a tagging run.
  const writes = yield* Semaphore.make(1);
  const interactive = { busyTimeoutMs: Store.INTERACTIVE_BUSY_TIMEOUT_MS };

  const rebuild: TareCapabilities["Service"]["rebuild"] = Effect.fn("TareCapabilities.rebuild")(
    function* (input) {
      const db = yield* Store.open(home);
      const { scanned, mined } = yield* Effect.gen(function* () {
        return {
          scanned: yield* Scan.scan(db, home),
          mined: yield* Mine.mine(db, home, input),
        };
      }).pipe(Semaphore.withPermit(writes));
      const tagged = input?.ask ? yield* Tag.tagAll(db, input.ask) : null;
      const { edges, indexed } = yield* Effect.gen(function* () {
        return {
          edges: yield* Edges.build(db),
          indexed: yield* Store.attempt("reindex", () => Lookup.reindex(db)),
        };
      }).pipe(Semaphore.withPermit(writes));
      return { scanned, mined, tagged, edges, indexed };
    },
    Effect.scoped,
    Effect.provide(platform),
    Semaphore.withPermit(rebuilds),
  );

  const lookup: TareCapabilities["Service"]["lookup"] = Effect.fn("TareCapabilities.lookup")(
    function* (input) {
      const db = yield* Store.open(home, interactive);
      // Nothing has built the graph on this home yet: a search of it would find nothing at all.
      const unbuilt = yield* Store.attempt(
        "lookup",
        () => db.prepare("SELECT 1 FROM nodes LIMIT 1").get() === undefined,
      );
      if (unbuilt) yield* settle(db).pipe(Semaphore.withPermit(writes));
      const results = yield* Store.attempt("lookup", () =>
        Lookup.lookup(db, input.query, input.limit),
      );
      const nowMs = yield* Clock.currentTimeMillis;
      // Recording must never cost the developer the answer they asked for.
      yield* Store.attempt("recordLookup", () =>
        Lookup.recordLookup(db, {
          query: input.query,
          results,
          project: Lookup.projectKey(input.cwd),
          nowMs,
        }),
      ).pipe(
        Effect.catchTags({
          CapabilityStoreError: (error) =>
            Effect.logWarning("tare could not record a capability lookup", error),
        }),
      );
      return results;
    },
    Effect.scoped,
    Effect.provide(platform),
  );

  const shelved: TareCapabilities["Service"]["shelved"] = Effect.gen(function* () {
    const db = yield* Store.open(home, interactive);
    return yield* Store.attempt("shelvedSummary", () => Lookup.shelvedSummary(db));
  }).pipe(Effect.scoped, Effect.provide(platform), Effect.withSpan("TareCapabilities.shelved"));

  /** The graph as the disk is now: a plan made from a stale one would shelve the wrong things. */
  const reconcile = Effect.fn("TareCapabilities.reconcile")(function* (db: Store.Store) {
    yield* Scan.scan(db, home);
    yield* Edges.build(db);
    yield* Store.attempt("reindex", () => Lookup.reindex(db));
  });

  /** After a change the paths in the graph are stale; a rebuild fixes what this cannot. */
  const settle = (db: Store.Store) =>
    reconcile(db).pipe(
      Effect.catch((error) =>
        Effect.logWarning("tare could not refresh the capability graph", error),
      ),
    );

  const plan = (db: Store.Store, reports: ReadonlyArray<Shelve.ShelveReport>) =>
    Store.attempt("shelvePlan", () => ({
      items: reports,
      usageEvidence: Shelve.hasUsageEvidence(db),
    }));

  const shelvePlan: TareCapabilities["Service"]["shelvePlan"] = Effect.gen(function* () {
    const db = yield* Store.open(home, interactive);
    yield* reconcile(db);
    return yield* plan(db, yield* Shelve.preview(db, home));
  }).pipe(
    Effect.scoped,
    Effect.provide(platform),
    Semaphore.withPermit(writes),
    Effect.withSpan("TareCapabilities.shelvePlan"),
  );

  const applyShelvePlan: TareCapabilities["Service"]["applyShelvePlan"] = Effect.fn(
    "TareCapabilities.applyShelvePlan",
  )(
    function* (input) {
      const db = yield* Store.open(home, interactive);
      yield* reconcile(db);
      const reports = yield* Shelve.apply(db, home, new Set(input.ids));
      yield* settle(db);
      return yield* plan(db, reports);
    },
    Effect.scoped,
    Effect.provide(platform),
    Semaphore.withPermit(writes),
  );

  const shelve: TareCapabilities["Service"]["shelve"] = Effect.fn("TareCapabilities.shelve")(
    function* (input) {
      const db = yield* Store.open(home, interactive);
      // A skill written since the last rebuild is on disk and not yet in the graph.
      yield* Scan.scan(db, home);
      const result = yield* Activate.shelve(db, home, input.name);
      if (result.action !== "none") yield* settle(db);
      return result;
    },
    Effect.scoped,
    Effect.provide(platform),
    Semaphore.withPermit(writes),
  );

  const activate: TareCapabilities["Service"]["activate"] = Effect.fn("TareCapabilities.activate")(
    function* (input) {
      const db = yield* Store.open(home, interactive);
      // One shelved since the last rebuild is in the vault and not yet in the graph under its id.
      yield* Scan.scan(db, home);
      const result = yield* Activate.activate(db, home, input.name, {
        plugins: input.plugins ?? true,
      });
      if (result.ok && result.was === "vaulted") {
        const nowMs = yield* Clock.currentTimeMillis;
        yield* Store.write(db, "recordActivation", () =>
          Lookup.recordActivation(db, {
            nodeId: result.id,
            name: input.name,
            was: "vaulted",
            project: Lookup.projectKey(input.cwd),
            nowMs,
          }),
        ).pipe(
          Effect.catchTags({
            CapabilityStoreError: (error) =>
              Effect.logWarning("tare could not record a capability activation", error),
          }),
        );
      }
      if (result.action !== "none") yield* settle(db);
      return result;
    },
    Effect.scoped,
    Effect.provide(platform),
    Semaphore.withPermit(writes),
  );

  return TareCapabilities.of({
    rebuild,
    lookup,
    shelved,
    shelvePlan,
    applyShelvePlan,
    shelve,
    activate,
  });
});

export const layer = (options: TareCapabilitiesOptions) =>
  Layer.effect(TareCapabilities, make(options));
