// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are read at module load, to build test tables before any Effect runs.
// What the Python tare answered for each input, written by `fixtures/generate.py`.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { TareAutonomyLevel } from "@t3tools/contracts/tareLibrary";

import type { DecisionEntry } from "../src/decisionLog.ts";
import type { Verdict } from "../src/screen.ts";

export const FIXTURES = NodePath.join(import.meta.dirname, "fixtures");

interface PythonEnding {
  readonly answer: string;
  readonly why: string;
  readonly approach: string;
  readonly reply: string;
  readonly items?: ReadonlyArray<{ task: string; approach: string; agenda_id?: number }>;
}

type GitOutput = Readonly<Record<string, string>>;

export interface PythonStop {
  readonly session: string;
  readonly level: TareAutonomyLevel;
  readonly continues: number;
  /** Rounds the Python was told had already run, without replaying each. */
  readonly rounds_before: number;
  readonly transcript_reset: boolean;
  readonly transcript_added: string | null;
  readonly last_message: string;
  readonly raw: string | null;
  readonly at: string;
  readonly rc: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly asked: boolean;
  readonly prompt: string | null;
}

interface Golden {
  readonly constants: Readonly<Record<string, unknown>>;
  readonly gate_golden: Readonly<Record<string, boolean>>;
  readonly gate: ReadonlyArray<{ text: string; hit: readonly [string, string] | null }>;
  readonly repr: ReadonlyArray<{ text: string; repr: string }>;
  readonly parse: ReadonlyArray<{ output: string; verdict: Verdict | null }>;
  readonly screen: ReadonlyArray<{
    verdict: Verdict;
    continues: number;
    limit: number;
    level: TareAutonomyLevel;
    outward: string | null;
    screened: Verdict;
  }>;
  readonly instruction: string;
  readonly decide: ReadonlyArray<{
    text: string | null;
    continues: number;
    keep_going: boolean;
    reason: string;
    instruction: string;
  }>;
  readonly ending: ReadonlyArray<{
    output: string;
    last_object: Record<string, unknown> | null;
    said: PythonEnding | null;
  }>;
  readonly next_reply: ReadonlyArray<{
    items: ReadonlyArray<{ task: string; approach: string; id?: number }>;
    why: string;
    reply: string;
  }>;
  readonly with_approach: ReadonlyArray<{
    prompt: string;
    name: string;
    line: string;
    text: string;
  }>;
  readonly history: { told: ReadonlyArray<DecisionEntry>; text: string };
  readonly repeats: ReadonlyArray<{
    why: string;
    told: ReadonlyArray<DecisionEntry>;
    repeats: boolean;
  }>;
  readonly in_tab: { home: string; cases: ReadonlyArray<{ command: string; hit: string | null }> };
  readonly turns: ReadonlyArray<readonly [role: string, text: string, at: string | null]>;
  readonly conversation: ReadonlyArray<{
    turns: ReadonlyArray<
      readonly [role: "DEVELOPER" | "ASSISTANT", unit: string, count: number]
    > | null;
    last_message: string;
    opening: string;
    tail: string;
  }>;
  readonly git: ReadonlyArray<{ git: GitOutput; text: string }>;
  readonly workspace: ReadonlyArray<{
    trees: ReadonlyArray<GitOutput & { name: string }>;
    now: number;
    text: string;
  }>;
  readonly slug: ReadonlyArray<{ repo: string; slug: string }>;
  readonly profile: { repo: string; file: string; text: string };
  readonly review_prompt: ReadonlyArray<{
    repo: string;
    opening: string;
    tail: string;
    git: string;
    plan: string;
    profile: string;
    round: number;
    level: TareAutonomyLevel;
    prompt: string;
  }>;
  readonly ending_prompt: ReadonlyArray<{
    project: string;
    opening: string;
    tail: string;
    state?: string;
    profile?: string;
    round_?: number;
    transcript?: string;
    history?: string;
    agenda?: string;
    prompt: string;
  }>;
  readonly agenda: {
    repo: string;
    before: string;
    ops: ReadonlyArray<{
      kind: "add" | "mark";
      tasks?: ReadonlyArray<string>;
      ref?: string;
      status?: "open" | "given" | "done" | "dropped";
      session?: string;
      approach?: string;
      at: string;
      result: ReadonlyArray<{ id: number }> | { id: number } | null;
      file: string;
      rendered: string;
    }>;
  };
  readonly log: {
    entries: ReadonlyArray<DecisionEntry>;
    start: string;
    text: string;
    with_noise: string;
    recent: ReadonlyArray<{
      limit: number;
      repo: string | null;
      entries: ReadonlyArray<DecisionEntry>;
    }>;
  };
  readonly stops: {
    repo: string;
    plan: string;
    git: GitOutput;
    strategy_before: string;
    agenda_seeded_at: string;
    stops: ReadonlyArray<PythonStop>;
    log: string;
    strategy: string;
  };
}

/** The fixtures exactly as the Python wrote them. */
export const pythonGolden = Object.fromEntries(
  NodeFS.readFileSync(NodePath.join(FIXTURES, "golden.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const { name, value } = JSON.parse(line) as { name: string; value: unknown };
      return [name, value];
    }),
) as unknown as Golden;

/** The git output of a fixture, keyed by the command that gave it. */
export const gitOutput = <K extends string>(
  commands: Readonly<Record<K, ReadonlyArray<string>>>,
  output: GitOutput,
) =>
  Object.fromEntries(
    Object.entries<ReadonlyArray<string>>(commands).map(([key, args]) => [
      key,
      output[args.join(" ")] ?? "",
    ]),
  ) as Record<K, string>;

/**
 * The sentences that named the Python's command line, and what Tare3 types instead: the one
 * place the supervisor's words differ from the Python's on purpose. The fixture file keeps the
 * Python's words; `golden` is that file with these three sentences in Tare3's.
 */
export const PYTHON_COMMAND_LINES: ReadonlyArray<readonly [python: string, native: string]> = [
  [
    'and register it with `swarm done-check set "<command>"`. Each time you stop, it is run, and you are sent back with its output until it passes.',
    "and say what it is. Run it yourself before you stop, and keep going until it passes.",
  ],
  [
    'as a finding (`tare propose "<the claim>" --tool <tool> --evidence "<what showed it>"`) so the next session does not have to dig again. The developer reviews proposals; do not use `tare remember` for this.',
    "as a finding with the `tare_propose_memory` tool (the claim as `text`, what showed it as `evidence`) so the next session does not have to dig again. The developer reviews proposals.",
  ],
  [
    "close it with `swarm agenda done <id>` so it is not handed out again.",
    "say so with its number (#<id>) in your closing message, so it is not handed out again.",
  ],
];

const inJson = (text: string) => JSON.stringify(text).slice(1, -1);

/** Strings at any depth, including a sentence held inside a line of JSON. */
function inNativeWords<T>(value: T): T {
  if (typeof value === "string") {
    return PYTHON_COMMAND_LINES.reduce<string>(
      (text, [python, native]) =>
        text.replaceAll(python, native).replaceAll(inJson(python), inJson(native)),
      value,
    ) as T;
  }
  if (Array.isArray(value)) return value.map(inNativeWords) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, inNativeWords(item)]),
    ) as T;
  }
  return value;
}

export const golden = inNativeWords(pythonGolden);
