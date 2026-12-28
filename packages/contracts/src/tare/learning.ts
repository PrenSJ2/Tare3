/**
 * What tare's learner did on its last pass, and what it left for the developer to decide: rules
 * it would add to the global `CLAUDE.md` (lessons) and skills it drafted from repeated work.
 */
import * as Schema from "effect/Schema";

export const TareLearningPass = Schema.Struct({
  /** ISO stamps, seconds precision; `finished` is empty for a pass that died. */
  started: Schema.String,
  finished: Schema.String,
  ok: Schema.Boolean,
  projects: Schema.Array(Schema.String),
  /** Harvested finding names, and `proposed <id>` for each proposal filed. */
  findings: Schema.Array(Schema.String),
  personas: Schema.Array(Schema.String),
  /** `<project>/<memory file>` for each feedback memory written. */
  memories: Schema.Array(Schema.String),
  drafts: Schema.Array(Schema.String),
  /** Procedures the draft gate held back. */
  held: Schema.Array(Schema.String),
  /** Entries a session was given and the developer then corrected. */
  disputed: Schema.Array(Schema.String),
  /** Conversations read. */
  reflected: Schema.Number,
  lessons: Schema.Number,
  repaired: Schema.Number,
  errors: Schema.Array(Schema.String),
  /** The pass in one line, as tare's log has it. */
  summary: Schema.String,
});
export type TareLearningPass = typeof TareLearningPass.Type;

/**
 * Why Tare3 leaves learning alone: the Python tare's timer is installed and would run its own
 * pass over the same files, or the server was told to leave every job to the Python.
 */
export const TareLearningStandDown = Schema.Literals(["python-timer", "python-forced"]);
export type TareLearningStandDown = typeof TareLearningStandDown.Type;

export const TareLearningStatus = Schema.Struct({
  running: Schema.Boolean,
  standingDown: Schema.NullOr(TareLearningStandDown),
  everyMinutes: Schema.Number,
  /** ISO stamp of the next pass on the schedule; null while standing down or running. */
  nextPassAt: Schema.NullOr(Schema.String),
  lastPass: Schema.NullOr(TareLearningPass),
});
export type TareLearningStatus = typeof TareLearningStatus.Type;

export const TareLearningInput = Schema.Struct({});
export type TareLearningInput = typeof TareLearningInput.Type;

export const TareLessonStatus = Schema.Literals(["proposed", "accepted", "rejected"]);
export type TareLessonStatus = typeof TareLessonStatus.Type;

export const TareLesson = Schema.Struct({
  /** Its place among every lesson ever stored; settling one never renumbers the rest. */
  number: Schema.Number,
  rule: Schema.String,
  why: Schema.String,
  project: Schema.String,
  /** The first characters of the conversation it came from. */
  session: Schema.String,
  status: Schema.String,
  /** How many conversations have shown it. */
  sightings: Schema.optional(Schema.Number),
});
export type TareLesson = typeof TareLesson.Type;

export const TareLessonsInput = Schema.Struct({
  status: Schema.optional(Schema.Union([TareLessonStatus, Schema.Literal("all")])),
});
export type TareLessonsInput = typeof TareLessonsInput.Type;

export const TareLessonList = Schema.Struct({ lessons: Schema.Array(TareLesson) });
export type TareLessonList = typeof TareLessonList.Type;

export const TareLessonSettleInput = Schema.Struct({
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  /** Accepting adds the rule to the global `CLAUDE.md`. */
  accept: Schema.Boolean,
});
export type TareLessonSettleInput = typeof TareLessonSettleInput.Type;

export const TareLessonRef = Schema.Struct({ number: TareLessonSettleInput.fields.number });
export type TareLessonRef = typeof TareLessonRef.Type;

export const TareSkillDraftName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,80}$/),
);

export const TareSkillDraftSummary = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  /** ISO time its `SKILL.md` was last written, which is when tare drafted it. */
  draftedAt: Schema.optional(Schema.String),
  /** How many conversations walked through the procedure. */
  sightings: Schema.optional(Schema.Number),
});
export type TareSkillDraftSummary = typeof TareSkillDraftSummary.Type;

export const TareSkillDraftList = Schema.Struct({ drafts: Schema.Array(TareSkillDraftSummary) });
export type TareSkillDraftList = typeof TareSkillDraftList.Type;

export const TareSkillDraftRef = Schema.Struct({ name: TareSkillDraftName });
export type TareSkillDraftRef = typeof TareSkillDraftRef.Type;

export const TareSkillDraft = Schema.Struct({
  ...TareSkillDraftSummary.fields,
  /** The draft's `SKILL.md`. */
  content: Schema.String,
});
export type TareSkillDraft = typeof TareSkillDraft.Type;

export const TareSkillDraftAccepted = Schema.Struct({
  /** Where the skill was installed. */
  path: Schema.String,
});
export type TareSkillDraftAccepted = typeof TareSkillDraftAccepted.Type;

/** One entry tare put in front of sessions, and how it fared in them. */
export const TareMemoryOutcome = Schema.Struct({
  name: Schema.String,
  used: Schema.Number,
  held: Schema.Number,
  disputed: Schema.Number,
  lastUsed: Schema.String,
  lastDisputed: Schema.String,
});
export type TareMemoryOutcome = typeof TareMemoryOutcome.Type;

export const TareMemoryOutcomeList = Schema.Struct({ outcomes: Schema.Array(TareMemoryOutcome) });
export type TareMemoryOutcomeList = typeof TareMemoryOutcomeList.Type;
