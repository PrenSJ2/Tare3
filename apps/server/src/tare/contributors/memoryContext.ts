/**
 * Saved knowledge that applies to a message, put ahead of it (`tare prompt-hook`). Reaches every
 * provider that reads per-turn app context; the adapters send a block once and again when it
 * changes.
 */
import * as Injection from "@t3tools/tare-library/injection";
import * as Effect from "effect/Effect";

import type { TareContributor } from "../TareContributors.ts";

/** How many conversations' folders are kept for a steer, which is not always told its folder. */
const FOLDERS_KEPT = 1024;

export const make = Effect.gen(function* () {
  const injection = yield* Injection.make();
  const folders = new Map<string, string>();

  const contributor: TareContributor = {
    name: "memoryContext",
    area: "injection",
    replaces: "prompt-hook",
    turnContext: Effect.fn("memoryContext.turnContext")(function* (input) {
      if (input.cwd !== null) {
        folders.delete(input.threadId);
        if (folders.size >= FOLDERS_KEPT) folders.delete(folders.keys().next().value ?? "");
        folders.set(input.threadId, input.cwd);
      }
      const told = yield* injection.forPrompt({
        prompt: input.prompt,
        cwd: input.cwd ?? folders.get(input.threadId) ?? null,
        sessionId: input.sessionId,
      });
      return told === null ? [] : [{ key: "tare_memory", text: told.block }];
    }),
  };
  return contributor;
});
