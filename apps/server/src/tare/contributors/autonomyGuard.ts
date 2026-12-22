import * as NodeOS from "node:os";

import { inTabDenied, inTabDeniedReason } from "@t3tools/tare-supervisor/guard";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Predicate from "effect/Predicate";

import * as TareCarryOn from "../TareCarryOn.ts";
import type { TareContributor } from "../TareContributors.ts";

/**
 * While `high` is carrying a conversation on, nobody is there to stop a command that would delete
 * the developer's home folder or the whole disk. Everything else is the conversation's to do, and
 * nothing is refused while the developer is driving.
 */
export const make = Effect.gen(function* () {
  const carryOn = yield* TareCarryOn.TareCarryOn;
  const fs = yield* FileSystem.FileSystem;
  const home = yield* fs
    .realPath(NodeOS.homedir())
    .pipe(Effect.orElseSucceed(() => NodeOS.homedir()));

  return {
    name: "autonomyGuard",
    area: "supervisor",
    replaces: "swarm-autonomy",
    preToolUse: Effect.fn("TareAutonomyGuard.preToolUse")(function* (input) {
      const command = Predicate.isObject(input.input) ? input.input.command : undefined;
      if (input.tool !== "Bash" || typeof command !== "string" || command === "") return null;
      const held = yield* carryOn.get(input.threadId);
      if (held.continues === 0 || held.level !== "high") return null;
      const hit = inTabDenied(command, home);
      return hit === null ? null : { deny: inTabDeniedReason(hit) };
    }),
  } satisfies TareContributor;
});
