import { approach, readApproach, type Chosen } from "@t3tools/tare-router/approach";
import { address, decide, type Decision } from "@t3tools/tare-router/decide";
import { knownProjects, ordinaryIn, type RouterWorld } from "@t3tools/tare-router/rules";

import type { Case, WhereCase } from "./cases.ts";

/** A machine with no word list: every project name counts as an ordinary word, as on Linux. */
const world = (entry: WhereCase): RouterWorld => ({
  projectsRoot: "/home/user/code",
  rootEntries: entry.projects.map((project) => project.path.split("/").at(-1) ?? ""),
  holdsProjects: false,
  home: "/home/user",
  ordinary: ordinaryIn(null),
});

/** The question the server would send for this case; null when a rule answers without one. */
export function question(entry: Case): string | null {
  if (entry.asks === "how") {
    const how = approach(entry.prompt);
    return "ask" in how ? how.ask : null;
  }
  const step = stepFor(entry);
  return "ask" in step ? step.ask : null;
}

function stepFor(entry: WhereCase) {
  const known = knownProjects(entry.projects);
  const here = world(entry);
  const where = address(entry.prompt, undefined, known, here);
  return decide({
    prompt: where.text,
    target: where.target,
    forced: where.forced,
    known,
    world: here,
  });
}

/** The route the developer gets from the model's reply, through the server's own reading. */
export function whereOutcome(entry: WhereCase, reply: string): Decision {
  const step = stepFor(entry);
  return "ask" in step ? step.answered(reply) : step;
}

/** The approach a session would be given, through the server's own reading. */
export const howOutcome = (reply: string): Chosen => readApproach(reply);
