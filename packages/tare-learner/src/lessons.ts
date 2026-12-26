/**
 * Feedback the developer said applies everywhere (`reflect.propose_lesson`, `settle_lesson`). It
 * waits for them: accepting one edits the global `CLAUDE.md` every session reads.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { listAt, readIfPresent } from "./state.ts";
import { flat, isObject, type Json, slug, stripNewlines, text } from "./text.ts";

const LESSONS_HEADING = "## Learned by tare";

export type LessonStatus = "proposed" | "accepted" | "rejected";

export interface Lesson {
  /** Its 1-based place among every lesson ever stored; settling one never renumbers the rest. */
  readonly number: number;
  readonly rule: string;
  readonly why: string;
  readonly project: string;
  readonly session: string;
  readonly status: string;
}

const lessonAt = (raw: unknown, index: number): Lesson => {
  const lesson = isObject(raw) ? raw : {};
  return {
    number: index + 1,
    rule: text(lesson.rule),
    why: text(lesson.why),
    project: text(lesson.project),
    session: text(lesson.session),
    status: text(lesson.status),
  };
};

export const lessonsIn = (state: Json) =>
  (Array.isArray(state.lessons) ? state.lessons : []).map(lessonAt);

/** True when the rule is new: one already stored, settled or not, is never proposed again. */
export const proposeLesson = (state: Json, item: Json, project: string, session: string) => {
  const rule = flat(item.rule);
  if (!rule) return false;
  const lessons = listAt(state, "lessons");
  if (lessons.map(lessonAt).some((lesson) => slug(lesson.rule) === slug(rule))) return false;
  lessons.push({ rule, why: flat(item.why), project, session, status: "proposed" });
  return true;
};

/** Mark lesson `number` settled; null when it is not one that is waiting. */
export const settleLessonIn = (state: Json, number: number, accept: boolean) => {
  const raw = Array.isArray(state.lessons) ? state.lessons[number - 1] : undefined;
  if (!isObject(raw) || raw.status !== "proposed") return null;
  raw.status = accept ? "accepted" : "rejected";
  return lessonAt(raw, number - 1);
};

/** Put rejected lesson `number` back to waiting; null when it is not a rejected one. */
export const reproposeLessonIn = (state: Json, number: number) => {
  const raw = Array.isArray(state.lessons) ? state.lessons[number - 1] : undefined;
  if (!isObject(raw) || raw.status !== "rejected") return null;
  raw.status = "proposed";
  return lessonAt(raw, number - 1);
};

/** The rule as a bullet at the end of the global `CLAUDE.md`, under tare's heading. */
export const appendLesson = Effect.fn("TareLearner.appendLesson")(function* (
  claudeHome: string,
  lesson: Lesson,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const target = path.join(claudeHome, "CLAUDE.md");
  let content = Option.getOrElse(yield* readIfPresent(target), () => "");
  if (!content.includes(LESSONS_HEADING)) {
    content = `${stripNewlines(content)}\n\n${LESSONS_HEADING}\n`;
  }
  const why = lesson.why ? ` (${lesson.why})` : "";
  yield* fs.makeDirectory(claudeHome, { recursive: true });
  yield* fs.writeFileString(target, `${stripNewlines(content)}\n- ${lesson.rule}${why}\n`);
});
