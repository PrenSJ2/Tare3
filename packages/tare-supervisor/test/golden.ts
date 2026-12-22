// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are read at module load, to build test tables before any Effect runs.
// What the Python tare answered for each input, written by `fixtures/generate.py`.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { TareAutonomyLevel } from "@t3tools/contracts";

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

export const golden = Object.fromEntries(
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
