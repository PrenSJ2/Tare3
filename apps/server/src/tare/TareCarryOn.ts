/**
 * How far tare's supervisor has carried each conversation on, held in memory: a restart starts
 * every count again, and nothing here is written to `autonomy.json`, which the Python rewrites
 * under a lock Node cannot take. Kept apart from the supervisor so the tool guard, which is built
 * below the runtime, can read it.
 */
import type { TareAutonomyLevel } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export interface CarriedOn {
  /** Times in a row the conversation was sent back to work. */
  readonly continues: number;
  /** Of those, the latest ones in a row in which it ran nothing. */
  readonly idle: number;
  /** The level it was last carried on at. */
  readonly level: TareAutonomyLevel;
}

const NOT_CARRIED: CarriedOn = { continues: 0, idle: 0, level: "normal" };

export class TareCarryOn extends Context.Service<
  TareCarryOn,
  {
    readonly get: (threadId: string) => Effect.Effect<CarriedOn>;
    /** Count one more carry-on, and give the new count. */
    readonly carriedOn: (threadId: string, level: TareAutonomyLevel) => Effect.Effect<number>;
    readonly setIdle: (threadId: string, idle: number) => Effect.Effect<void>;
    /** The conversation was let stop, or the developer took it back. */
    readonly reset: (threadId: string) => Effect.Effect<void>;
  }
>()("t3/tare/TareCarryOn") {}

export const make = Effect.sync(() => {
  const held = new Map<string, CarriedOn>();
  const get = (threadId: string) => held.get(threadId) ?? NOT_CARRIED;
  return TareCarryOn.of({
    get: Effect.fn("TareCarryOn.get")((threadId) => Effect.sync(() => get(threadId))),
    carriedOn: Effect.fn("TareCarryOn.carriedOn")((threadId, level) =>
      Effect.sync(() => {
        const next = { ...get(threadId), continues: get(threadId).continues + 1, level };
        held.set(threadId, next);
        return next.continues;
      }),
    ),
    setIdle: Effect.fn("TareCarryOn.setIdle")((threadId, idle) =>
      Effect.sync(() => {
        if (idle === 0 && !held.has(threadId)) return;
        held.set(threadId, { ...get(threadId), idle });
      }),
    ),
    reset: Effect.fn("TareCarryOn.reset")((threadId) =>
      Effect.sync(() => void held.delete(threadId)),
    ),
  });
});

export const layer = Layer.effect(TareCarryOn, make);
