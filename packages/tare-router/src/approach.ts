/**
 * `swarm.router.approach`: how the work should be done, as against where. The prompt's own words
 * decide when they ask for something; otherwise one question goes to a model, and anything but a
 * known approach in its answer means none. `+learn` asks for the lesson to be proposed afterwards.
 */
import { APPROACH_PROMPT_SIGNATURE } from "@t3tools/tare-library/promptSignatures";
import { isApproach, type Approach } from "@t3tools/tare-supervisor/approach";
import { collapse, head, pythonStr, strip, truthy } from "@t3tools/tare-supervisor/python";

import { parse, PROMPT_CHARS } from "./decide.ts";

/** Fewer words than this and there is no "how" to decide. */
export const APPROACH_MIN_WORDS = 8;

const APPROACH_PROMPT = (prompt: string) =>
  `${APPROACH_PROMPT_SIGNATURE} Decide HOW the session should do it, not where. Reply with one JSON object and nothing else. Do not use tools.

<<<
${prompt}
>>>

Pick the ONE approach that fits best. More machinery costs more (several agents use many times the tokens of one) and only pays when the work is wide or the stakes are high; when in doubt, "direct".

- "direct": one session, in its checkout. Questions, small or single changes, anything sequential and clear. The usual answer.
- "plan": a change across several files or with an unclear shape, where reading first and writing the plan down avoids rework.
- "tdd": a bug to reproduce and fix, or behaviour that can be pinned by a test before it is written.
- "subagents": several independent things to read, research or search (areas of a codebase, options to compare, sources), combined by one session that does the edits.
- "review": a change that matters (security, money, data, a public API, a tricky refactor) that should be checked by a reviewer who did not write it.
- "worktree": a risky or experimental change, or one that must not touch the checkout where other work is going on.
- "best-of-n": a hard problem with no obvious approach and a test to judge by: a few genuinely different attempts, the best one kept.
- "workflow": a large fan-out over many similar items (every file, every endpoint, every module) or a multi-stage pipeline with each part verified.
- "ralph": a long mechanical job with a done-check a machine can run (all tests pass, no type errors, the migration is complete, zero lint errors): loop until it passes.
- "recursive": an input far bigger than one context (a huge log, a whole large codebase, a long dataset) to be split, answered piece by piece, and combined.

Also say "learn": true when the work is likely to uncover a non-obvious cause worth remembering (a hard bug, a confusing failure, an environment problem), else false.

{"approach": "<one of the above>", "learn": true|false, "why": "<one short sentence>"}`;

// Asked for in the prompt's own words: no model needed. Checked in order.
const SAID: ReadonlyArray<readonly [Approach, RegExp]> = [
  ["workflow", /\b(use|run|with) (a |the )?workflows?\b/i],
  ["ralph", /\bralph\b|\b(loop|keep going|iterate) until\b/i],
  [
    "best-of-n",
    /\bbest[- ]of[- ]?(n|\d+)\b|\b(several|multiple|two|three|four|five|\d+) (different |separate )?attempts\b/i,
  ],
  [
    "worktree",
    /\b(in|use|with|own|separate|new) (a |its own |a separate |a new )?(git )?worktrees?\b/i,
  ],
  ["tdd", /\b(tdd|test[- ]first|red[- ]green)\b/i],
  ["review", /\b(second opinion|independent review|get it reviewed|review it after)\b/i],
  ["subagents", /\b(sub-?agents?|in parallel|parallel agents?)\b/i],
  ["plan", /\b(plan (it )?first|make a plan|plan mode)\b/i],
];

export interface Chosen {
  /** One of `APPROACHES`, perhaps with `+learn`; empty when nothing could be decided. */
  readonly approach: string;
  readonly why: string;
}

const NONE: Chosen = { approach: "", why: "" };

/** The model's answer to the approach question, as `router.approach` reads it. */
export function readApproach(raw: string | null): Chosen {
  const data = parse(raw ?? "");
  const name = strip(truthy(data?.approach) ? pythonStr(data?.approach) : "").toLowerCase();
  if (data === null || !isApproach(name)) return NONE;
  return {
    approach: data.learn === true ? `${name}+learn` : name,
    why: collapse(truthy(data.why) ? pythonStr(data.why) : ""),
  };
}

/**
 * `router.approach` up to its model call: the answer when the prompt's words give one or the
 * prompt is too short to need one, else the question to ask (read the answer with `readApproach`).
 */
export function approach(prompt: string): Chosen | { readonly ask: string } {
  const text = strip(prompt);
  for (const [name, said] of SAID) {
    if (said.test(text)) return { approach: name, why: "the prompt asks for it" };
  }
  if (collapse(text).split(" ").filter(Boolean).length < APPROACH_MIN_WORDS) return NONE;
  return { ask: APPROACH_PROMPT(head(text, PROMPT_CHARS)) };
}
