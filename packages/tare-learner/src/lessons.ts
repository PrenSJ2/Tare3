/**
 * Feedback the developer said applies everywhere (`reflect.propose_lesson`, `settle_lesson`).
 * Accepting one edits the global `CLAUDE.md` every session reads, so it waits until
 * `MEMORY_SIGHTINGS` sessions have said it, or for the developer.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { listAt, readIfPresent } from "./state.ts";
import { flat, isObject, type Json, slug, strings, stripNewlines, text } from "./text.ts";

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
  /** How many sessions have said it. One the Python stored names only its first. */
  readonly sightings: number;
}

const sessionsOf = (lesson: Json) => [
  ...new Set([text(lesson.session), ...strings(lesson.sessions)].filter(Boolean)),
];

const lessonAt = (raw: unknown, index: number): Lesson => {
  const lesson = isObject(raw) ? raw : {};
  return {
    number: index + 1,
    rule: text(lesson.rule),
    why: text(lesson.why),
    project: text(lesson.project),
    session: text(lesson.session),
    status: text(lesson.status),
    sightings: Math.max(1, sessionsOf(lesson).length),
  };
};

export const lessonsIn = (state: Json) =>
  (Array.isArray(state.lessons) ? state.lessons : []).map(lessonAt);

/**
 * Count `session` saying the rule. The lesson it is, and whether it is new; null when the rule is
 * settled, which is never proposed again, or when this session was already counted.
 */
export const proposeLesson = (state: Json, item: Json, project: string, session: string) => {
  const rule = flat(item.rule);
  if (!rule) return null;
  const lessons = listAt(state, "lessons");
  const at = lessons.findIndex((raw, index) => slug(lessonAt(raw, index).rule) === slug(rule));
  if (at < 0) {
    lessons.push({ rule, why: flat(item.why), project, session, status: "proposed" });
    return { added: true, lesson: lessonAt(lessons.at(-1), lessons.length - 1) };
  }
  const raw = lessons[at];
  if (!isObject(raw) || raw.status !== "proposed") return null;
  const sessions = sessionsOf(raw);
  if (sessions.includes(session)) return null;
  raw.sessions = [...sessions, session];
  return { added: false, lesson: lessonAt(raw, at) };
};

/** Mark lesson `number` settled; null when it is not one that is waiting. */
const settleLessonIn = (state: Json, number: number, accept: boolean) => {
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
const appendLesson = Effect.fn("TareLearner.appendLesson")(function* (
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

/** Settle waiting lesson `number`, an accepted one into the global `CLAUDE.md`; null when it is not waiting. */
export const settleLesson = Effect.fn("TareLearner.settleLessonIn")(function* (
  claudeHome: string,
  state: Json,
  number: number,
  accept: boolean,
) {
  const lesson = settleLessonIn(state, number, accept);
  if (lesson && accept) yield* appendLesson(claudeHome, lesson);
  return lesson;
});
