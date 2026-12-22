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
import * as Semaphore from "effect/Semaphore";

import * as Lookup from "./lookup.ts";
import * as Mine from "./mine.ts";
import * as Scan from "./scan.ts";
import * as Store from "./store.ts";
import * as Tag from "./tag.ts";
import type { VaultManifestError } from "./vault.ts";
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
  readonly indexed: number;
}

export class TareCapabilities extends Context.Service<
  TareCapabilities,
  {
    /**
     * Inventory, usage, tags when `ask` is given, then the search index. Rebuilds run one at a
     * time; a second call waits for the first.
     */
    readonly rebuild: (options?: {
      readonly ask?: Tag.Ask;
      readonly ownPromptSignatures?: ReadonlyArray<string>;
    }) => Effect.Effect<
      RebuildResult,
      Store.CapabilityStoreError | CapabilityScanError | VaultManifestError
    >;
    /**
     * Capabilities that fit `query`, shelved ones included, best first. The search is recorded
     * against `cwd`'s project as a `lookup`, or a `miss` when nothing matched.
     */
    readonly lookup: (input: {
      readonly query: string;
      readonly cwd: string;
      readonly limit?: number;
    }) => Effect.Effect<ReadonlyArray<Lookup.LookupResult>, Store.CapabilityStoreError>;
  }
>()("@t3tools/tare-capabilities/TareCapabilities") {}

export const make = Effect.fn("TareCapabilities.make")(function* (
  options: TareCapabilitiesOptions,
) {
  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const home = options.claudeHome;
  const rebuilds = yield* Semaphore.make(1);

  const rebuild: TareCapabilities["Service"]["rebuild"] = Effect.fn("TareCapabilities.rebuild")(
    function* (input) {
      const db = yield* Store.open(home);
      const scanned = yield* Scan.scan(db, home);
      const mined = yield* Mine.mine(db, home, input);
      const tagged = input?.ask ? yield* Tag.tagAll(db, input.ask) : null;
      const indexed = yield* Store.attempt("reindex", () => Lookup.reindex(db));
      return { scanned, mined, tagged, indexed };
    },
    Effect.scoped,
    Effect.provide(platform),
    Semaphore.withPermit(rebuilds),
  );

  const lookup: TareCapabilities["Service"]["lookup"] = Effect.fn("TareCapabilities.lookup")(
    function* (input) {
      const db = yield* Store.open(home);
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

  return TareCapabilities.of({ rebuild, lookup });
});

export const layer = (options: TareCapabilitiesOptions) =>
  Layer.effect(TareCapabilities, make(options));
