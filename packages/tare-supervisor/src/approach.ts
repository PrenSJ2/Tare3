/**
 * `swarm.router`'s approaches: how a session is told to do the work, in the Python's sentences.
 * `ralph`, `LEARN_LINE` and `CLOSE_LINE` differ on purpose: they named the Python's command
 * line, which a Tare3 conversation does not have. `test/golden.ts` holds each pair.
 */
export const APPROACHES = [
  "direct",
  "plan",
  "tdd",
  "subagents",
  "review",
  "worktree",
  "best-of-n",
  "workflow",
  "ralph",
  "recursive",
] as const;
export type Approach = (typeof APPROACHES)[number];

export const isApproach = (value: string): value is Approach =>
  (APPROACHES as ReadonlyArray<string>).includes(value);

/** `direct` has no line: it is the usual answer and needs nothing said. */
export const APPROACH_LINES: Readonly<Partial<Record<Approach, string>>> = {
  plan: "Plan before you change anything: read what this touches, write the plan (files, order, how you will check it) and keep to it; revise the plan rather than drifting from it.",
  tdd: "Work test-first: write a failing test that shows the problem or the behaviour, watch it fail, make it pass, and run the whole suite before calling it done.",
  subagents:
    "Split the reading and research into its independent pieces and run them as parallel subagents (the Agent tool), each with a narrow brief; keep the edits in this one session, and check what they bring back before you rely on it.",
  review:
    "When it works, get an independent review before calling it done: a fresh subagent given the diff and the original ask, not your reasoning. Fix what it finds that is real, and say what you rejected and why.",
  worktree:
    "Do this in its own git worktree (EnterWorktree, or `git worktree add`) so it stays apart from other work in this checkout, and say which branch it is on when you finish.",
  "best-of-n":
    'This is worth more than one attempt: try two or three genuinely different approaches in separate worktrees (subagents with isolation "worktree"), judge them by the tests and the diff, keep the best and say why it won.',
  workflow:
    "Use a workflow for this: fan the work out to agents with the Workflow tool, keep it to the size it needs, and verify each part that comes back.",
  // No done-check runs at a stop here: the conversation runs its own.
  ralph:
    "Before you start, decide the command that proves this is done (it must exit 0 only when the work is finished: tests, a type check, a count that reaches zero) and say what it is. Run it yourself before you stop, and keep going until it passes. Work in small steps and commit each one.",
  recursive:
    "The input is bigger than one context: do not read it whole. Split it (by file, module, date range or chunk), give each piece to a subagent with the same question, split again any piece that is still too big, and combine the answers yourself.",
};

export const LEARN_LINE =
  "If this turns out to have a non-obvious cause or a fix you had to dig for, propose it when you are done as a finding with the `tare_propose_memory` tool (the claim as `text`, what showed it as `evidence`) so the next session does not have to dig again. The developer reviews proposals.";

export const FAN_OUT_LINE =
  "These are independent, and the developer has asked for as much as possible to get done, with a workflow on each item: run them in parallel -- a workflow over the items, or one subagent per item, each in its own git worktree -- then check each result, merge what holds up, and report what did not.";

// Nothing closes an agenda item from inside a conversation here; the judge reads what it says.
export const CLOSE_LINE =
  "\n\nWhen an item is finished, say so with its number (#<id>) in your closing message, so it is not handed out again.";

/** `router.approach_line`: what a session is given for `tdd`, `subagents+learn` and so on. */
export function approachLine(name: string): string {
  const plus = name.indexOf("+");
  const base = plus < 0 ? name : name.slice(0, plus);
  const flag = plus < 0 ? "" : name.slice(plus + 1);
  return [isApproach(base) ? (APPROACH_LINES[base] ?? "") : "", flag === "learn" ? LEARN_LINE : ""]
    .filter(Boolean)
    .join(" ");
}

/** `router.with_approach`: `prompt` followed by how to do it, when that is anything but direct. */
export function withApproach(prompt: string, name: string): string {
  const line = approachLine(name);
  return line && prompt ? `${prompt}\n\n${line}` : prompt;
}
