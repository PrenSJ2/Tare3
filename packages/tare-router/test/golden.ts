// oxlint-disable effecttsgo/node-builtin-import -- the fixtures are read at module load, to build test tables before any test runs.
// What the Python tare answered for each input, written by `fixtures/generate.py`.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { Decision } from "../src/decide.ts";
import type { KnownProject } from "../src/rules.ts";

interface PythonDecide {
  readonly prompt: string;
  readonly target: string | null;
  readonly forced: boolean;
  /** What the model seam gave back: text, `"unasked"`, `"raises"`, or something that is not text. */
  readonly raw: unknown;
  /** The names of the projects known for this case; null for all of them. */
  readonly known: ReadonlyArray<string> | null;
  readonly asked: string | null;
  readonly decision: Decision;
}

interface Golden {
  readonly constants: {
    readonly APPROACHES: ReadonlyArray<string>;
    readonly GENERIC: ReadonlyArray<string>;
    readonly SLUG_STOP: ReadonlyArray<string>;
    readonly MODEL_PROJECTS: number;
    readonly MAX_CANDIDATES: number;
    readonly PROMPT_CHARS: number;
    readonly APPROACH_MIN_WORDS: number;
  };
  readonly known: ReadonlyArray<KnownProject>;
  readonly root_entries: ReadonlyArray<string>;
  readonly ordinary: {
    readonly words: ReadonlyArray<string>;
    readonly cases: ReadonlyArray<{ word: string; ordinary: boolean }>;
    readonly without_a_list: boolean;
  };
  readonly names: {
    readonly rows: ReadonlyArray<{ path: string; at: number }>;
    readonly projects: ReadonlyArray<KnownProject>;
  };
  readonly named: ReadonlyArray<{ prompt: string; named: ReadonlyArray<string> }>;
  readonly distinctive: ReadonlyArray<{ name: string; distinctive: boolean }>;
  readonly starts_new: ReadonlyArray<{ prompt: string; starts: boolean }>;
  readonly new_name: ReadonlyArray<{ prompt: string; name: string }>;
  readonly slugify: ReadonlyArray<{ text: string; limit: number; slug: string }>;
  readonly proposed: ReadonlyArray<{ name: string; proposed: readonly [string, string] }>;
  readonly resolve_target: ReadonlyArray<{
    target: string;
    hits: ReadonlyArray<string>;
    how: string;
  }>;
  readonly near: ReadonlyArray<{ target: string; near: ReadonlyArray<string> }>;
  readonly build_prompt: ReadonlyArray<{
    prompt: string;
    known: number;
    named: ReadonlyArray<string>;
    text: string;
  }>;
  readonly build_prompt_many: string;
  readonly parse: ReadonlyArray<{ output: string; parsed: Record<string, unknown> | null }>;
  readonly decide: ReadonlyArray<PythonDecide>;
  readonly decide_without_root: ReadonlyArray<PythonDecide>;
  readonly approach: ReadonlyArray<{
    prompt: string;
    raw: string | null;
    asked: string | null;
    approach: string;
    why: string;
  }>;
  readonly route: ReadonlyArray<{
    prompt: string;
    target: string | null;
    raw: string | null;
    how: string | null;
    route: Record<string, unknown>;
  }>;
  readonly route_log: { readonly text: string };
}

export const golden = JSON.parse(
  NodeFS.readFileSync(NodePath.join(import.meta.dirname, "fixtures", "golden.json"), "utf8"),
) as Golden;
