/**
 * The seam between the You page's wire and the pass that learns the developer's traits across
 * every project. `TareYou` asks only this; the pass is whichever layer provides it.
 */
import type { TareYouStatus } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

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
