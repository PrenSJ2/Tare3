import * as Schema from "effect/Schema";

import { TareMemoryName, TareMemoryScope } from "../tareLibrary.ts";

const Term = Schema.String.check(Schema.isMaxLength(200));
const Terms = Schema.Array(Term).check(Schema.isMaxLength(20));

export const TareMemoryRecallInput = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(500)),
  /** The project the search is made from; another project's findings are ranked down, not hidden. */
  project: Schema.NullOr(Term),
});
export type TareMemoryRecallInput = typeof TareMemoryRecallInput.Type;

/** One search hit: the claim only. The entry itself is in the memory list, by `name`. */
export const TareMemoryRecalled = Schema.Struct({
  name: Schema.String,
  summary: Schema.String,
  scope: Schema.String,
  /** `verified` unless tare was less sure. */
  confidence: Schema.String,
  supersededBy: Schema.NullOr(Schema.String),
  score: Schema.Number,
  /** False for a finding saved for another project than the one searched from. */
  inScopeHere: Schema.Boolean,
});
export type TareMemoryRecalled = typeof TareMemoryRecalled.Type;

export const TareMemoryRecallResult = Schema.Struct({
  results: Schema.Array(TareMemoryRecalled),
});
export type TareMemoryRecallResult = typeof TareMemoryRecallResult.Type;

/** A preference saved directly, in the developer's words, with no proposal in between. */
export const TareMemoryRememberInput = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(4000)),
  /** It is put in front of a prompt that names one of these. */
  when: Terms,
  scope: TareMemoryScope,
  projects: Terms,
  tools: Terms,
});
export type TareMemoryRememberInput = typeof TareMemoryRememberInput.Type;

export const TareMemoryRemembered = Schema.Struct({
  /** The saved preference's name, as the memory list gives it. */
  name: Schema.String,
});
export type TareMemoryRemembered = typeof TareMemoryRemembered.Type;

export const TareMemoryForgetInput = Schema.Struct({ name: TareMemoryName });
export type TareMemoryForgetInput = typeof TareMemoryForgetInput.Type;

export const TareMemoryStaleInput = Schema.Struct({});
export type TareMemoryStaleInput = typeof TareMemoryStaleInput.Type;

/** A saved entry whose files have changed in its repository since it was saved. */
export const TareMemoryStaleEntry = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["finding", "preference"]),
  project: Schema.String,
  changed: Schema.Array(Schema.String),
});
export type TareMemoryStaleEntry = typeof TareMemoryStaleEntry.Type;

export const TareMemoryStaleResult = Schema.Struct({
  entries: Schema.Array(TareMemoryStaleEntry),
});
export type TareMemoryStaleResult = typeof TareMemoryStaleResult.Type;

export const TareMemoryLintInput = Schema.Struct({});
export type TareMemoryLintInput = typeof TareMemoryLintInput.Type;

export const TareMemoryLintStore = Schema.Literals([
  "auto-memory",
  "auto-memory (tare)",
  "claude-md",
  "finding",
  "preference",
]);
export type TareMemoryLintStore = typeof TareMemoryLintStore.Type;

/** One place a rule is written down. `text` is cut short; `ref` is a path on the server. */
export const TareMemoryLintEntry = Schema.Struct({
  store: TareMemoryLintStore,
  /** `""` for a rule that is not tied to a project. */
  project: Schema.String,
  ref: Schema.String,
  text: Schema.String,
});
export type TareMemoryLintEntry = typeof TareMemoryLintEntry.Type;

export const TareMemoryLintGroup = Schema.Struct({
  /** Names the group when it is proposed; stable while its first entry stays where it is. */
  key: Schema.String,
  entries: Schema.Array(TareMemoryLintEntry),
});
export type TareMemoryLintGroup = typeof TareMemoryLintGroup.Type;

/**
 * What the check across every store of rules found (`tare lint-memory`). Each list is capped;
 * the counts say how many there were.
 */
export const TareMemoryLintReport = Schema.Struct({
  /** The same rule saved in two or more projects and nowhere for all of them. */
  repeats: Schema.Array(TareMemoryLintGroup),
  repeatCount: Schema.Number,
  /** The same rule written twice in one place. */
  twice: Schema.Array(TareMemoryLintGroup),
  twiceCount: Schema.Number,
  /** Two rules about one thing where one says not to. */
  conflicts: Schema.Array(TareMemoryLintGroup),
  conflictCount: Schema.Number,
});
export type TareMemoryLintReport = typeof TareMemoryLintReport.Type;

export const TareMemoryProposePromotionsInput = Schema.Struct({
  /** The repeats to file, by `key`; every repeat when null. */
  keys: Schema.NullOr(
    Schema.Array(Schema.String.check(Schema.isMaxLength(2000))).check(Schema.isMaxLength(100)),
  ),
});
export type TareMemoryProposePromotionsInput = typeof TareMemoryProposePromotionsInput.Type;

export const TareMemoryPromotionsFiled = Schema.Struct({
  /** Ids of the proposals filed; a repeat already saved or already waiting files none. */
  filed: Schema.Array(Schema.String),
});
export type TareMemoryPromotionsFiled = typeof TareMemoryPromotionsFiled.Type;
