import {
  TARE_CAPABILITY_ACTIVATE_TOOL,
  TARE_CAPABILITY_LOOKUP_TOOL,
} from "@t3tools/contracts/tare/capabilities";
import type { ShelvedSummary } from "@t3tools/tare-capabilities/lookup";
import * as CapabilityGraph from "@t3tools/tare-capabilities/TareCapabilities";
import * as Effect from "effect/Effect";

import { TareContributorError, type TareContributor } from "../TareContributors.ts";

const NAME = "capabilityNotice";

const counted = (count: number, kind: string) => `${count} ${kind}${count === 1 ? "" : "s"}`;

/** What an agent is told about the skills and agents it cannot see, or null when none is shelved. */
export function capabilityNotice(shelved: ShelvedSummary): string | null {
  if (shelved.count === 0) return null;
  const kinds = shelved.kinds.map(([kind, count]) => counted(count, kind)).join(", ");
  return [
    `${shelved.count} ${shelved.count === 1 ? "capability" : "capabilities"} (${kinds}) ${shelved.count === 1 ? "is" : "are"} shelved and NOT listed anywhere in this context.`,
    ...(shelved.tags.length > 0 ? [`They cover: ${shelved.tags.join(", ")}.`] : []),
    `Before concluding that no skill or subagent exists for a task, call the ${TARE_CAPABILITY_LOOKUP_TOOL} tool with what you need. Bring a shelved one back with ${TARE_CAPABILITY_ACTIVATE_TOOL}.`,
  ].join("\n");
}

// A conversation keeps what it was told, so the notice is sent again only once it has changed.
const REMEMBERED_THREADS = 500;

export const make = Effect.gen(function* () {
  const graph = yield* CapabilityGraph.TareCapabilities;
  const told = new Map<string, string>();

  return {
    name: NAME,
    area: null,
    replaces: "hookline",
    turnContext: Effect.fn("capabilityNotice.turnContext")(function* (input) {
      const shelved = yield* graph.shelved.pipe(
        Effect.mapError((cause) => new TareContributorError({ contributor: NAME, cause })),
      );
      const text = capabilityNotice(shelved);
      if (text === null || told.get(input.threadId) === text) return [];
      told.delete(input.threadId);
      told.set(input.threadId, text);
      if (told.size > REMEMBERED_THREADS) {
        for (const oldest of told.keys()) {
          told.delete(oldest);
          break;
        }
      }
      return [{ key: "tare_capabilities", text }];
    }),
  } satisfies TareContributor;
});
