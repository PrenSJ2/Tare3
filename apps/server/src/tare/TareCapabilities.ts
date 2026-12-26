/**
 * Finding, shelving and restoring skills and agents, for the Skills page and for agents. The
 * work is `@t3tools/tare-capabilities`'; this turns its answers into what clients are sent.
 */
import {
  type TareCapabilityChange,
  type TareCapabilityLookupResult,
  type TareShelvePlan,
} from "@t3tools/contracts/tare/capabilities";
import { TareLibraryError } from "@t3tools/contracts/tareLibrary";
import type { ChangeResult } from "@t3tools/tare-capabilities/activate";
import type { ShelveReport } from "@t3tools/tare-capabilities/shelve";
import * as CapabilityGraph from "@t3tools/tare-capabilities/TareCapabilities";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";

export class TareCapabilities extends Context.Service<
  TareCapabilities,
  {
    /**
     * Skills and agents that fit `query`, shelved ones included. `cwd` is the project the search
     * is recorded against; the server's own folder when the caller has none.
     */
    readonly lookup: (input: {
      readonly query: string;
      readonly limit?: number | undefined;
      readonly cwd?: string | undefined;
    }) => Effect.Effect<TareCapabilityLookupResult, TareLibraryError>;
    readonly shelve: (name: string) => Effect.Effect<TareCapabilityChange, TareLibraryError>;
    /**
     * Brings a shelved skill or agent back. Only with `plugins` does it also switch a disabled
     * plugin on, which rewrites Claude Code's settings: the developer's call, not an agent's.
     */
    readonly restore: (input: {
      readonly name: string;
      readonly cwd?: string | undefined;
      readonly plugins: boolean;
    }) => Effect.Effect<TareCapabilityChange, TareLibraryError>;
    readonly shelvePlan: Effect.Effect<TareShelvePlan, TareLibraryError>;
    readonly applyShelvePlan: (
      ids: ReadonlyArray<string>,
    ) => Effect.Effect<TareShelvePlan, TareLibraryError>;
  }
>()("t3/tare/TareCapabilities") {}

type GraphError = Effect.Error<
  | ReturnType<CapabilityGraph.TareCapabilities["Service"]["activate"]>
  | ReturnType<CapabilityGraph.TareCapabilities["Service"]["applyShelvePlan"]>
>;

const toLibraryError =
  (operation: string) =>
  (error: GraphError): TareLibraryError => {
    switch (error._tag) {
      case "CapabilityStoreError":
      case "CapabilityScanError":
        return new TareLibraryError({
          operation,
          reason: "io",
          detail:
            "tare's capability index could not be read or written. Another program may be using it; try again in a moment.",
          cause: error,
        });
      case "SettingsError":
      case "VaultWriteError":
        return new TareLibraryError({
          operation,
          reason: "io",
          detail: error.message,
          cause: error,
        });
      case "VaultManifestError":
      case "VaultLookupError":
      case "NoUsageEvidenceError":
        return new TareLibraryError({ operation, reason: "conflict", detail: error.message });
    }
  };

/** `service/capabilities.py`: a change that did not happen is an error the caller can show. */
const toChange = (operation: string, result: ChangeResult) =>
  result.ok
    ? Effect.succeed<TareCapabilityChange>({
        id: result.id,
        changed: result.action !== "none",
        message: result.message,
        unpromoted: result.unpromoted ?? [],
        path: result.path ?? null,
      })
    : Effect.fail(
        new TareLibraryError({
          operation,
          reason: result.message.includes("does not match") ? "not-found" : "conflict",
          detail: result.message,
        }),
      );

const toPlan = (plan: {
  readonly items: ReadonlyArray<ShelveReport>;
  readonly usageEvidence: boolean;
}): TareShelvePlan => ({
  usageEvidence: plan.usageEvidence,
  items: plan.items.map((item) => ({
    id: item.id,
    kind: item.kind,
    name: item.name,
    estTokens: item.estTokens,
    status: item.status,
    reason: item.reason,
    protectedBy: item.protectedBy,
    error: item.error ?? null,
  })),
});

const make = Effect.gen(function* () {
  const graph = yield* CapabilityGraph.TareCapabilities;
  const { cwd: serverCwd } = yield* ServerConfig.ServerConfig;

  const lookup: TareCapabilities["Service"]["lookup"] = Effect.fn("TareCapabilities.lookup")(
    function* (input) {
      const results = yield* graph
        .lookup({
          query: input.query,
          cwd: input.cwd ?? serverCwd,
          ...(input.limit === undefined ? {} : { limit: input.limit }),
        })
        .pipe(Effect.mapError(toLibraryError("lookup")));
      return {
        matches: results.map((result) => ({
          id: result.id,
          name: result.name,
          kind: result.kind,
          state: result.state,
          purpose: result.purposeLine,
          whenToUse: result.whenToUse,
          invocations: result.invocations,
          score: result.score,
          chains: result.chains,
        })),
      };
    },
  );

  const shelve: TareCapabilities["Service"]["shelve"] = Effect.fn("TareCapabilities.shelve")(
    function* (name) {
      const result = yield* graph.shelve({ name }).pipe(Effect.mapError(toLibraryError("shelve")));
      return yield* toChange("shelve", result);
    },
  );

  const restore: TareCapabilities["Service"]["restore"] = Effect.fn("TareCapabilities.restore")(
    function* (input) {
      const result = yield* graph
        .activate({ name: input.name, cwd: input.cwd ?? serverCwd, plugins: input.plugins })
        .pipe(Effect.mapError(toLibraryError("restore")));
      return yield* toChange("restore", result);
    },
  );

  const shelvePlan: TareCapabilities["Service"]["shelvePlan"] = graph.shelvePlan.pipe(
    Effect.map(toPlan),
    Effect.mapError(toLibraryError("shelvePlan")),
  );

  const applyShelvePlan: TareCapabilities["Service"]["applyShelvePlan"] = Effect.fn(
    "TareCapabilities.applyShelvePlan",
  )(function* (ids) {
    return toPlan(
      yield* graph
        .applyShelvePlan({ ids })
        .pipe(Effect.mapError(toLibraryError("applyShelvePlan"))),
    );
  });

  return TareCapabilities.of({ lookup, shelve, restore, shelvePlan, applyShelvePlan });
});

export const layer = Layer.effect(TareCapabilities, make);
