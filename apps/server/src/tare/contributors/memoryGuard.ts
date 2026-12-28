/**
 * What a session may not do to tare's memory (`tare guard-hook`). What is saved is put in front
 * of later sessions, so a session only proposes; tare keeps what enough conversations raise and
 * the developer the rest. This refuses a session writing the brain's files or running the
 * developer's decision commands. Reading is fine. Claude only: no other provider asks first.
 */
import * as NodeOS from "node:os";

import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";

import type { TareContributor } from "../TareContributors.ts";

const WRITE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const WRITES =
  /(?:\btee\b|\bcp\b|\bmv\b|\brm\b|\bln\b|\btruncate\b|\bsed\s+(?:-\w*\s+)*-i|\bpython3?\b|\bperl\b|\bruby\b|\bnode\b)/;
/** A redirect's target: `> file`, `>> file`, `2> file`; not `2>&1` or `>&2`. */
const REDIRECT = /\d*>{1,2}(?!&)\s*(['"]?)([^\s'";|&]+)\1/g;
const DECIDE = /\btare\s+(?:proposals\s+(?:accept|reject|revise)|confirm|archive|forget)\b/;
/** How the Python names the brain whatever the home is; kept so the two refuse the same text. */
const BRAIN_IN_HOME = ".claude/brain";

export const WHY =
  "tare's saved findings and preferences are not written by a session. " +
  "Propose instead: call `tare_propose_memory` with the claim and the evidence quoted (kind " +
  "`contest` and the entry's name if a saved one is wrong). tare saves a proposal once three " +
  "conversations have raised it; the developer decides a contest in the Library.";

const text = (value: unknown) => (typeof value === "string" ? value : "");

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const store = yield* TareLibrary.TareLibraryStore;
  const home = NodeOS.homedir();

  /** Python's `Path.resolve()`: links followed as far as the path exists, the rest kept. */
  const resolve = Effect.fn("memoryGuard.resolve")(function* (file: string) {
    let current = file;
    const rest: string[] = [];
    for (;;) {
      const real = yield* fs.realPath(current).pipe(Effect.option);
      if (Option.isSome(real)) return path.join(real.value, ...rest);
      const parent = path.dirname(current);
      if (parent === current) return path.join(current, ...rest);
      rest.unshift(path.basename(current));
      current = parent;
    }
  });

  const refuses = Effect.fn("memoryGuard.refuses")(function* (
    tool: string,
    input: unknown,
    cwd: string | null,
  ) {
    // Asked before every tool call: the ones that cannot write are answered without the disk.
    if (tool !== "Bash" && !WRITE_TOOLS.has(tool)) return false;
    const args = Predicate.isObject(input) ? input : {};
    const brain = yield* resolve(store.brainDir);
    const inside = Effect.fn("memoryGuard.inside")(function* (target: string) {
      const expanded =
        target === "~" || target.startsWith("~/") ? path.join(home, target.slice(1)) : target;
      const file = yield* resolve(path.resolve(cwd ?? home, expanded));
      return file === brain || file.startsWith(brain + path.sep);
    });

    if (WRITE_TOOLS.has(tool)) {
      const target = text(args.file_path) || text(args.notebook_path);
      return target !== "" && (yield* inside(target));
    }
    const command = text(args.command);
    if (DECIDE.test(command)) return true;
    const namesBrain =
      command.includes(BRAIN_IN_HOME) ||
      command.includes(brain) ||
      command.includes(store.brainDir);
    if (!namesBrain) return false;
    if (WRITES.test(command)) return true;
    for (const redirect of command.matchAll(REDIRECT)) {
      const target = redirect[2] ?? "";
      if (target.includes(BRAIN_IN_HOME) || (yield* inside(target))) return true;
    }
    return false;
  });

  const contributor: TareContributor = {
    name: "memoryGuard",
    area: "injection",
    replaces: "guard-hook",
    preToolUse: ({ tool, input, cwd }) =>
      Effect.map(refuses(tool, input, cwd), (refused) => (refused ? { deny: WHY } : null)),
  };
  return contributor;
});
