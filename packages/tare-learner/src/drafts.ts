/**
 * Procedures the developer walked a session through (`reflect.note_procedure`, `write_draft` and
 * the review calls). One sighting is a candidate; seen in `MEMORY_SIGHTINGS` sessions it is drafted
 * as a skill and installed, if the gate lets it through. One the gate holds stays a candidate.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { MEMORY_SIGHTINGS } from "@t3tools/tare-library/autoKeep";

import { check, installedSkills } from "./draftgate.ts";
import { descriptionOf } from "./memoryIndex.ts";
import { listDirectory, objectAt } from "./state.ts";
import { flat, head, isObject, type Json, slug, strings, strip, text, title } from "./text.ts";

const draftsDir = Effect.fn("TareLearner.draftsDir")(function* (claudeHome: string) {
  return (yield* Path.Path).join(claudeHome, "tare", "skill-drafts");
});

const skillsDir = Effect.fn("TareLearner.skillsDir")(function* (claudeHome: string) {
  return (yield* Path.Path).join(claudeHome, "skills");
});

export const procedureName = (item: Json) => slug(item.matches) || slug(item.name);

/** The gate's reasons for holding candidate `name` back, as last checked. */
export const heldReasons = (state: Json, name: string) => {
  const entry = isObject(state.procedures) ? state.procedures[name] : undefined;
  return isObject(entry) ? strings(entry.held) : [];
};

export const renderDraft = (
  name: string,
  entry: {
    readonly description: string;
    readonly steps: ReadonlyArray<string>;
    readonly sessions: ReadonlyArray<string>;
    readonly projects: ReadonlyArray<string>;
  },
) =>
  [
    "---",
    `name: ${name}`,
    `description: ${entry.description || title(name)}`,
    "---",
    "",
    `# ${title(name)}`,
    "",
    entry.description,
    "",
    "## Steps",
    "",
    entry.steps.map((step, index) => `${index + 1}. ${step}`).join("\n"),
    "",
    // `Drafted by tare` is what the trigger report looks for once the skill is installed.
    `_Drafted by tare from ${entry.sessions.length} sessions (${entry.projects.join(", ")})._`,
    "",
  ].join("\n");

/** Count a sighting. The candidate's name when this sighting installs it as a skill, else null. */
export const noteProcedure = Effect.fn("TareLearner.noteProcedure")(function* (
  claudeHome: string,
  state: Json,
  item: Json,
  project: string,
  session: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const candidates = objectAt(state, "procedures");
  const name = procedureName(item);
  const steps = (Array.isArray(item.steps) ? item.steps : [])
    .filter((step) => strip(text(step)))
    .map(flat);
  const known = isObject(candidates[name]);
  if (!name || (!known && steps.length < 3)) return null;
  if (!known) {
    candidates[name] = { description: "", steps: [], sessions: [], projects: [], drafted: false };
  }
  const entry = objectAt(candidates, name);
  if (text(item.description)) entry.description = head(flat(item.description), 300);
  const current = {
    description: text(entry.description),
    steps: strings(entry.steps),
    sessions: strings(entry.sessions),
    projects: strings(entry.projects),
  };
  if (steps.length >= current.steps.length) current.steps = steps.slice(0, 20);
  if (!current.sessions.includes(session)) current.sessions.push(session);
  if (!current.projects.includes(project)) current.projects.push(project);
  entry.steps = current.steps;
  entry.sessions = current.sessions;
  entry.projects = current.projects;
  if (current.sessions.length < MEMORY_SIGHTINGS || entry.rejected) return null;

  if (!entry.drafted) {
    // A draft the gate holds stays a candidate: a later sighting with better steps can pass.
    const problems = check(name, current, yield* installedSkills([yield* skillsDir(claudeHome)]));
    entry.held = problems;
    if (problems.length) return null;
    const folder = path.join(yield* draftsDir(claudeHome), name);
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.writeFileString(path.join(folder, "SKILL.md"), renderDraft(name, current));
    entry.drafted = true;
  }
  // Seen often enough to install unasked. A draft left waiting, by a count that was lower or by a
  // skill of its name, is tried again here; one already installed or rejected has no folder.
  const moved = yield* acceptDraft(claudeHome, name);
  return moved.status === "accepted" ? name : null;
});

/** How many sessions walked through the procedure draft `name` came from, when that is known. */
export const draftSightings = (state: Json, name: string) => {
  const entry = isObject(state.procedures) ? state.procedures[name] : undefined;
  return isObject(entry) ? { sightings: strings(entry.sessions).length } : {};
};

export interface SkillDraft {
  readonly name: string;
  readonly description: string;
  readonly content: string;
  /** ISO time `SKILL.md` was last written; absent when the file system does not say. */
  readonly draftedAt?: string;
  readonly sightings?: number;
}

export const listDrafts = Effect.fn("TareLearner.listDrafts")(function* (claudeHome: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* draftsDir(claudeHome);
  const drafts: SkillDraft[] = [];
  for (const name of yield* listDirectory(root)) {
    const file = path.join(root, name, "SKILL.md");
    const content = yield* fs.readFileString(file).pipe(Effect.option);
    if (content._tag === "Some") {
      const written = yield* fs.stat(file).pipe(
        Effect.map((info) => Option.getOrNull(info.mtime)),
        Effect.orElseSucceed(() => null),
      );
      drafts.push({
        name,
        description: descriptionOf(content.value),
        content: content.value,
        ...(written === null ? {} : { draftedAt: written.toISOString() }),
      });
    }
  }
  return drafts;
});

/** Move the draft into the installed skills. `missing` or `installed` when it cannot be. */
export const acceptDraft = Effect.fn("TareLearner.acceptDraft")(function* (
  claudeHome: string,
  name: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const source = path.join(yield* draftsDir(claudeHome), name);
  const skills = yield* skillsDir(claudeHome);
  const target = path.join(skills, name);
  if (!(yield* fs.exists(path.join(source, "SKILL.md")))) return { status: "missing" } as const;
  if (yield* fs.exists(target)) return { status: "installed", path: target } as const;
  yield* fs.makeDirectory(skills, { recursive: true });
  yield* fs.rename(source, target);
  return { status: "accepted", path: target } as const;
});

/** Delete the draft's folder; false when there is none. */
export const removeDraft = Effect.fn("TareLearner.removeDraft")(function* (
  claudeHome: string,
  name: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const source = (yield* Path.Path).join(yield* draftsDir(claudeHome), name);
  if (!(yield* fs.exists(source))) return false;
  yield* fs.remove(source, { recursive: true });
  return true;
});

/** A rejected candidate is never drafted again. */
export const markRejected = (state: Json, name: string) => {
  const entry = isObject(state.procedures) ? state.procedures[name] : undefined;
  if (!isObject(entry)) return;
  entry.drafted = true;
  entry.rejected = true;
};
