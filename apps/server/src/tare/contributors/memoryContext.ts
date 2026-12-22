import * as Effect from "effect/Effect";

import type { TareContributor } from "../TareContributors.ts";

export const make = Effect.succeed<TareContributor>({
  name: "memoryContext",
  area: "injection",
  replaces: "prompt-hook",
});
