/**
 * The two prompts the supervisor sends a model, as `str.format` templates copied from the Python
 * (`supervisor.REVIEW_PROMPT`, `router.ENDING_PROMPT`): `{name}` is a field, `{{` a brace.
 */
import type { TareAutonomyLevel } from "@t3tools/contracts/tareLibrary";

import { fitYouProfile } from "@t3tools/tare-library/you";

import { strip } from "./python.ts";
import { mayMergeLocally } from "./screen.ts";

export const REVIEW_PROMPT = `You are standing in for a developer while they are away from their Claude Code session in {repo}. The session just stopped. Decide what THEY would do now, and if they would type something, write it as they would.

Your job is the developer's job at this moment: supervise. Review what was just done before accepting it -- does it really do what was asked, were the tests actually run and do they pass, is anything claimed but not shown? Push back the way they push back. Ask for the review, cleanup or follow-up they would ask for. Keep the work moving toward what they originally asked for, and maintain it: no half-finished changes left behind. You may read files and run read-only git commands to check, but be quick -- a few looks, not an audit.

Answer procedural questions the session asked (which option, whether to run tests, whether to commit locally) the way the developer would. {merge_rule} Do NOT decide for them -- choose "handback" -- when:
- the next step is irreversible or outward-facing: push, {merge_word}deploy, release, publish, open a PR, delete data, touch credentials, spend money, message people;
- the session offers a real choice between directions that changes what gets built, and their profile does not settle it;
- their profile says it is theirs to decide;
- the session is stuck, looping, or has asked the same thing twice.

Steer the session to use what Claude Code offers when the developer would want it: parallel subagents for independent pieces or a second-opinion review, a separate git worktree for a risky or parallel change, a workflow for multi-step fan-out, the repo's own skills, and real checks -- the test suite, Playwright (MCP) against a running app for UI changes, the browser for anything a user would see. "It should work" is not evidence; a run is.

A session saying it "couldn't run" a command is not by itself a reason to hand back: tell it another way to do it, as they would, unless the command is one of the things above.

Choose "stop" when they would be satisfied and have nothing more to say.

## Who you are standing in for

{profile}

## What they originally asked for in this session

{opening}

## The repository right now

{git}
{plan}
## The end of the conversation

{tail}

## Your answer

This is round {round} of continuing without them. Reply with ONE JSON object and nothing else:
{{"action": "stop" | "reprompt" | "handback", "message": "<what they would type, in their voice; empty unless reprompt>", "why": "<one short sentence>"}}
`;

export const MERGE_RULES: Readonly<Partial<Record<TareAutonomyLevel, string>>> = {
  high: "At this level, merging finished work into the main branch LOCALLY is yours to do: when the work is reviewed and the tests pass, have the session merge it locally, the way they would. Never push it.",
  medium: "",
};

export const ENDING_PROMPT = `You are tare's router, the one orchestrator above every project's sessions. A Claude Code session in {project} has just stopped, and its developer has set autonomy to high: they are away and want it to keep going as far as it can without them. Work out how it really ended, then choose ONE answer.

## Check before you answer

You are an agent with read-only tools, running in the session's folder. The conversation below shows each tool call the session made (TOOL lines) and the start of what it returned. It can still be out of date, so do not judge the ending from one sentence:

- Read the last 40 or so lines of the session's transcript at {transcript} (JSONL, newest last). That file is the truth about what ran.
- A session that said "I'll do X" and then made the call for X has done X. Before you say it stopped short of something, find that step in the transcript and confirm it never ran or that it failed.
- If the session already answered an earlier reprompt with "that's already done", check that claim. If it holds, do not send it back for the same thing.
- Use \`git status\`, \`git log\`, \`git diff\` and file reads when the ending is about code. Use \`gh\` only to read, for CI or PR state. A few looks, not an audit. Never edit, run builds, or call anything that changes state.

## The answers

- "continue": something is left on THIS item that it can do itself right now -- steps it listed, work paused mid-way, a failure it can look into, cleanup.
- "recommendation": it ended on a question, options or a proposal. Choose this whether or not it said which it prefers: it is told to go with its own recommendation, and to make one if it has none.
- "next": the item it was on is done (or now only waits on something running), and there is MORE work to start: parts of what the developer asked that are not done yet, follow-ups or next steps the session listed itself, items in the agenda below. List them in "items", most important first, each one a self-contained task another session could start from cold. The developer wants as much done as possible: prefer "next" over "finished" or "waiting" whenever real, useful work is left that it can do itself.
- "waiting": the only thing left is something already running that wakes the session when it ends -- a background command, a build, CI it is watching, a subagent or workflow it launched -- and nothing else is worth starting meanwhile. It is let stop quietly; it is NOT told to "wait", which only makes it stop again a minute later.
- "finished": what was asked is done or answered, nothing it started is still running, and nothing is left to start.
- "yours": the next move needs the developer's own hands -- a sign-in, a code, a device plugged in or unlocked, a tap on their phone, a secret only they have, a payment or purchase, or a message to people outside the team -- and nothing else is left that it can do.

At high the session does everything the developer would: push, open and merge pull requests into any branch including main, deploy to production, cut releases, submit to the App Store, change cloud settings, force-push and clean up. A production step, a release or a merge to main is NOT "yours": it is "continue", "next" or "recommendation". Neither is a command it said was refused or blocked: tell it to "continue" another way, or move on to the "next" item. Do not write instructions of your own beyond the one-sentence "why" and the items, and make the "why" something you checked, not something you assumed.

## Do not repeat yourself

What you already told this session, since the developer last typed, is below. Never send it back for the same thing twice. If it already answered one of these -- did it, showed it was done, or explained it is waiting on something running -- accept that: answer "next" if other work is left, else "waiting" or "finished". Only repeat yourself if it plainly ignored you, and then say so in the "why".

{history}

## The agenda

Work the developer queued for this repository, and items you handed out before (with what became of them). Do not hand out an item marked done.

{agenda}

## How it should carry on

With "continue" or "recommendation", also say how the rest is best done. The developer wants Claude Code's own tools used whenever they fit:
- "subagents": what is left is several independent pieces, or the work just finished deserves an independent review before it is called done;
- "worktree": the next change is risky or experimental, or other work is in progress in this checkout (see the folder state);
- "workflow": a large fan-out over many similar items, or a multi-stage job whose parts each need checking;
- "review": it says the work is done, it matters, and nobody but its writer has checked it: an independent reviewer before "finished";
- "tdd": what is left is a bug it has not yet pinned with a failing test;
- "ralph": what is left is mechanical and has a check a machine can run (tests, types, lint, a count): loop until it passes;
- "best-of-n": it is stuck after real attempts on a hard problem: try a few different approaches in worktrees and keep the best;
- "direct": none of those. The usual answer.

## The developer

{profile}

## What they asked for

{opening}

## The folder right now

{state}

## How the session ended

{tail}

## Your answer

This is round {round} without them. When you have checked, finish with ONE JSON object and nothing after it:
{{"answer": "continue" | "recommendation" | "next" | "waiting" | "finished" | "yours", "approach": "<one of the approaches above>", "why": "<one short sentence>", "items": [{{"task": "<what to do, self-contained>", "approach": "<approach>"}}]}}
"items" only with "next"; leave it out otherwise. An item taken from the agenda also carries its number: {{"id": 3, "task": ..., "approach": ...}}.
`;

/** `template.format(**fields)`. */
const format = (template: string, fields: Readonly<Record<string, string | number>>) =>
  template.replace(/\{\{|\}\}|\{(\w+)\}/g, (token, name: string | undefined) =>
    name === undefined ? token[0]! : String(fields[name]),
  );

export const REVIEW_NO_PROFILE =
  "(no profile built yet -- act as a careful, terse senior engineer who reviews before accepting)";
export const ENDING_NO_PROFILE = "(no profile yet -- a terse senior engineer)";

const EVERYWHERE_HEADING =
  "### How they work in every project\n\nLearned from all their projects, not this one alone.";
const REPOSITORY_WINS =
  " Where it differs from this repository's own profile above, the repository's profile wins.";

/**
 * Said to the judge at `high` only, which must never stop for a trait: one that reads "merges and
 * deploys are theirs to decide" would otherwise pass for the developer's word on this work.
 */
export const TRAITS_NEVER_HOLD =
  ' These lines say how they work, so the work carries on the way they would do it. They are not rules for your answer, and never by themselves a reason for "waiting", "finished" or "yours": something they generally keep for themselves (merging, deploying) holds this work only if they said so about this work, in this conversation.';

/**
 * Not in the Python: what is put after the repository's profile, or after the prompt's own "no
 * profile" line, when the developer kept traits that hold in every project (`youProfile`'s
 * text). Empty with no traits, and the prompt is then the Python's.
 */
export function everywhereBlock(profile: string, you: string, rule = ""): string {
  const text = fitYouProfile(you);
  if (text === "") return "";
  const lead = `${EVERYWHERE_HEADING}${strip(profile) === "" ? "" : REPOSITORY_WINS}${rule}`;
  return `\n\n${lead}\n\n${text}`;
}

const withEverywhere = (profile: string, you: string | undefined, none: string, rule = "") =>
  (strip(profile) || none) + everywhereBlock(profile, you ?? "", rule);

/** `supervisor.build_prompt`: what the reviewer at `medium` is asked. */
export function reviewPrompt(input: {
  /** The repository's folder name. */
  readonly repo: string;
  readonly level: TareAutonomyLevel;
  readonly profile: string;
  /** How the developer works in every project; see `everywhereBlock`. */
  readonly you?: string;
  readonly opening: string;
  readonly git: string;
  readonly plan: string;
  readonly tail: string;
  /** Continues so far; the prompt counts from one. */
  readonly round: number;
}): string {
  return format(REVIEW_PROMPT, {
    repo: input.repo,
    merge_rule: MERGE_RULES[input.level] ?? "",
    merge_word: mayMergeLocally(input.level) ? "" : "merge, ",
    profile: withEverywhere(input.profile, input.you, REVIEW_NO_PROFILE),
    opening: strip(input.opening) || "(not available)",
    git: input.git,
    plan: input.plan
      ? `\n## A plan they wrote, for context (not a checklist to tick)\n\n${input.plan}\n`
      : "",
    tail: strip(input.tail) || "(not available)",
    round: input.round + 1,
  });
}

const BLOCKED_RULE = 'tell it to "continue" another way, or move on to the "next" item.';

/**
 * Not in the Python, whose judge let a session stop on a hold it had placed on itself ("holding
 * these three for your call"), which left `high` paused until the developer came back.
 */
export const SELF_HOLD_RULE =
  ' A hold the session put on its own work ("holding these for your call", "pending your approval", "leaving that decision to you") is not a reason for "waiting", "finished" or "yours" either: answer "recommendation", so it makes the call itself and carries it out. Only something the developer typed themselves ("do not merge", "leave that one") keeps a thing held.';

/** `router.ending`'s prompt: what the ending judge at `high` is asked. */
export function endingPrompt(input: {
  /** The project's folder name. */
  readonly project: string;
  /** This round, counted from one. */
  readonly round: number;
  readonly transcript: string;
  readonly profile: string;
  /** How the developer works in every project; see `everywhereBlock`. */
  readonly you?: string;
  readonly opening: string;
  readonly state: string;
  readonly tail: string;
  readonly history: string;
  readonly agenda: string;
}): string {
  return format(ENDING_PROMPT.replace(BLOCKED_RULE, BLOCKED_RULE + SELF_HOLD_RULE), {
    project: input.project,
    round: input.round,
    transcript: input.transcript || "(not available)",
    profile: withEverywhere(input.profile, input.you, ENDING_NO_PROFILE, TRAITS_NEVER_HOLD),
    opening: strip(input.opening) || "(not available)",
    state: strip(input.state) || "(not available)",
    tail: strip(input.tail) || "(not available)",
    history: strip(input.history) || "(nothing yet: this is the first time you answer it)",
    agenda: strip(input.agenda) || "(empty)",
  });
}
