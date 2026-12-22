/**
 * `swarm.routelog` and `router.Route`: one line in `<home>/swarm/routes.jsonl` for each stage of
 * a prompt's journey, joined by `id`. Append-only, in the Python's bytes, so both read one log.
 */
import { pythonJson } from "@t3tools/tare-library/format";

import type { Decision } from "./decide.ts";

/** Saved knowledge that applies to a routed prompt (`tare.prefs.Applied`). */
export interface RouteKnowledge {
  readonly name: string;
  readonly kind: "preference" | "finding";
  readonly text: string;
  readonly reason: string;
  readonly path: string;
}

/** `router.Route`, in the order its line is written. */
export interface Route extends Decision {
  /** Twelve hex characters. */
  readonly id: string;
  /** UTC to the second, `+00:00`. */
  readonly at: string;
  readonly prompt: string;
  readonly knowledge: ReadonlyArray<RouteKnowledge>;
  readonly forced: boolean;
  /** How the work should be done: empty, or an approach, perhaps with `+learn`. */
  readonly approach: string;
  readonly approach_why: string;
}

/** `Route.to_dict()`: the `routed` entry, keys in the Python's order. */
const routedEntry = (route: Route) => ({
  id: route.id,
  at: route.at,
  prompt: route.prompt,
  kind: route.kind,
  project: route.project,
  path: route.path,
  candidates: route.candidates.map(({ name, path, why }) => ({ name, path, why })),
  reason: route.reason,
  knowledge: route.knowledge.map(({ name, kind, text, reason, path }) => ({
    name,
    kind,
    text,
    reason,
    path,
  })),
  forced: route.forced,
  approach: route.approach,
  approach_why: route.approach_why,
  stage: "routed" as const,
});

/** The line `routelog.append` writes for a route. */
export const routedLine = (route: Route) => `${pythonJson(routedEntry(route))}\n`;
