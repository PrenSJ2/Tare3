/**
 * The gate a drafted skill passes before the developer sees it (`tare/draftgate.py`): rules, no
 * model. A skill's description is matched against every prompt for as long as it is installed, so
 * a vague one, a repeat of an installed one, or one carrying a token or a home directory is held
 * back with the reasons. The reasons are stored in `reflect.json` and shown as written here.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { DESCRIPTION } from "./memoryIndex.ts";
import { listDirectory } from "./state.ts";
import { flat, head, length, SPACE, strings, strip, words as split } from "./text.ts";

const DESCRIPTION_MIN = 25;
const DESCRIPTION_MAX = 300;
const STEPS_MIN = 3;
const STEP_WORDS_MIN = 3;
const OVERLAP = 0.6;

// Python's `\w` and `\b` follow Unicode, so they are spelled out for JavaScript.
const SECRET = new RegExp(
  String.raw`(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[\p{L}\p{N}_]{20,}|AKIA[0-9A-Z]{16}|xox[abp]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|(?:password|passwd|secret|token)[${SPACE}]*[:=][${SPACE}]*[^${SPACE}]{6,})`,
  "iu",
);
const HOME = /\/(?:Users|home)\/[A-Za-z0-9._-]+\//;
const VAGUE = new RegExp(
  String.raw`^(?:use (?:this|it)|helps?|for|a|an|the)?[${SPACE}]*(?:general|various|misc|stuff|things|tasks?)(?![\p{L}\p{N}_])`,
  "iu",
);
const NAME = /^[a-z0-9][a-z0-9-]{1,63}$/;

const words = (value: string) => new Set(value.toLowerCase().match(/[a-z0-9][a-z0-9_-]{2,}/g));

const overlap = (a: string, b: string) => {
  const left = words(a);
  const right = words(b);
  if (!left.size || !right.size) return 0;
  return left.intersection(right).size / Math.min(left.size, right.size);
};

/** Installed skills under `roots`, name to description; the first root to hold a name wins. */
export const installedSkills = Effect.fn("TareLearner.installedSkills")(function* (
  roots: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const known = new Map<string, string>();
  for (const root of roots) {
    for (const name of yield* listDirectory(root)) {
      if (known.has(name)) continue;
      const content = yield* fs
        .readFileString(path.join(root, name, "SKILL.md"))
        .pipe(Effect.option);
      if (content._tag === "None") continue;
      const found = DESCRIPTION.exec(head(content.value, 4000));
      known.set(name, found ? strip(found[1] ?? "").replace(/^["']+|["']+$/g, "") : "");
    }
  }
  return known;
});

/** What is wrong with drafting `entry` as skill `name`; nothing when it passes. */
export const check = (
  name: string,
  entry: { readonly description?: unknown; readonly steps?: unknown },
  installed: ReadonlyMap<string, string>,
) => {
  const problems: string[] = [];
  const description = flat(entry.description);
  const steps = strings(entry.steps);

  if (!NAME.test(name)) problems.push("its name is not a short kebab-case name");
  if (length(description) < DESCRIPTION_MIN) {
    problems.push("its description is too short to say when to use it");
  } else if (length(description) > DESCRIPTION_MAX) {
    problems.push("its description is longer than a trigger should be");
  } else if (VAGUE.test(description)) {
    problems.push("its description is too vague to trigger on the right prompts");
  }
  if (steps.length < STEPS_MIN) {
    problems.push(`it has fewer than ${STEPS_MIN} steps`);
  } else if (
    steps.filter((step) => split(step).length < STEP_WORDS_MIN).length >
    Math.floor(steps.length / 2)
  ) {
    problems.push("most of its steps are too terse to follow");
  }

  if (installed.has(name)) {
    problems.push(`a skill called ${name} is already installed`);
  } else {
    for (const [other, said] of installed) {
      if (said && overlap(description, said) >= OVERLAP) {
        problems.push(`its description repeats the installed skill ${other}`);
        break;
      }
    }
  }

  const body = [description, ...steps].join("\n");
  if (SECRET.test(body)) problems.push("it contains something that looks like a credential");
  if (HOME.test(body)) {
    problems.push("it names a home directory, so it would only work on one machine");
  }
  return problems;
};
