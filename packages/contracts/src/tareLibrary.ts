import * as Schema from "effect/Schema";

/** What the Python tare calls a finding's or preference's `scope`. */
export const TareMemoryScope = Schema.Literals(["universal", "tool", "project"]);
export type TareMemoryScope = typeof TareMemoryScope.Type;

export const TareMemoryStatus = Schema.Literals(["active", "contested", "archived"]);
export type TareMemoryStatus = typeof TareMemoryStatus.Type;

/**
 * A file name under `brain/findings` or `brain/preferences`, without `.md`. Hand-made files can
 * have any name, so only a path separator, a leading dot or a control character is refused.
 */
export const TareMemoryName = Schema.String.check(
  Schema.isPattern(/^[^./\\\p{Cc}][^/\\\p{Cc}]{0,199}$/u),
);
export type TareMemoryName = typeof TareMemoryName.Type;

export const TareMemoryEntry = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["finding", "preference"]),
  path: Schema.String,
  /** The claim itself: the body's first paragraph. */
  summary: Schema.String,
  body: Schema.String,
  scope: TareMemoryScope,
  projects: Schema.Array(Schema.String),
  tools: Schema.Array(Schema.String),
  /** A preference's terms: it is put in front of a prompt that names one. */
  appliesWhen: Schema.Array(Schema.String),
  status: TareMemoryStatus,
  statusNote: Schema.String,
  confidence: Schema.NullOr(Schema.String),
  supersededBy: Schema.NullOr(Schema.String),
  /** The developer's own words it rests on, when tare kept them. */
  evidence: Schema.NullOr(Schema.String),
  source: Schema.String,
  commit: Schema.NullOr(Schema.String),
  savedOn: Schema.NullOr(Schema.String),
  lastConfirmed: Schema.NullOr(Schema.String),
  /** `YYYY-MM-DD`: when it is due to be looked at again. */
  reviewBy: Schema.String,
  due: Schema.Boolean,
  /** Times it was put in front of a prompt, ever and in the last 30 days. */
  injected: Schema.Number,
  injectedRecently: Schema.Number,
});
export type TareMemoryEntry = typeof TareMemoryEntry.Type;

export const TareProposalKind = Schema.Literals(["finding", "preference", "supersede", "contest"]);
export type TareProposalKind = typeof TareProposalKind.Type;

export const TareProposalRaise = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  by: Schema.String,
  source: Schema.String,
  excerpt: Schema.String,
});
export type TareProposalRaise = typeof TareProposalRaise.Type;

export const TareProposal = Schema.Struct({
  id: Schema.String,
  kind: TareProposalKind,
  text: Schema.String,
  at: Schema.Number,
  when: Schema.Array(Schema.String),
  scope: Schema.String,
  projects: Schema.Array(Schema.String),
  tools: Schema.Array(Schema.String),
  why: Schema.String,
  how: Schema.String,
  target: Schema.String,
  source: Schema.String,
  excerpt: Schema.String,
  by: Schema.String,
  duplicateOf: Schema.String,
  unsupported: Schema.Array(Schema.String),
  /** Other sessions that raised the same thing; deciding this card decides them too. */
  also: Schema.Array(TareProposalRaise),
});
export type TareProposal = typeof TareProposal.Type;

export const TareMemoryList = Schema.Struct({
  entries: Schema.Array(TareMemoryEntry),
  proposals: Schema.Array(TareProposal),
});
export type TareMemoryList = typeof TareMemoryList.Type;

export const TareSkillState = Schema.Literals(["live", "shelved", "draft"]);
export type TareSkillState = typeof TareSkillState.Type;

export const TareSkill = Schema.Struct({
  /** The id the Python tare's index uses, e.g. `skill:name` or `skill:plugin@market:name`. */
  id: Schema.String,
  name: Schema.String,
  kind: Schema.Literals(["skill", "agent"]),
  origin: Schema.Literals(["user", "plugin", "draft"]),
  plugin: Schema.NullOr(Schema.String),
  state: TareSkillState,
  description: Schema.String,
  path: Schema.String,
  draftedByTare: Schema.Boolean,
  /** From tare's index, when there is one: how often lookup offered it and it was then used. */
  offered: Schema.Number,
  usedAfterOffer: Schema.Number,
  invocations: Schema.Number,
  lastUsed: Schema.NullOr(Schema.String),
  /** Offered often and rarely used: its description probably matches the wrong prompts. */
  needsFix: Schema.Boolean,
});
export type TareSkill = typeof TareSkill.Type;

export const TareSkillList = Schema.Struct({
  skills: Schema.Array(TareSkill),
  /** False when tare's index is absent, so use counts are unknown rather than zero. */
  indexed: Schema.Boolean,
});
export type TareSkillList = typeof TareSkillList.Type;

export const TareLibraryListInput = Schema.Struct({});
export type TareLibraryListInput = typeof TareLibraryListInput.Type;

export const TareMemoryRef = Schema.Struct({ name: TareMemoryName });
export type TareMemoryRef = typeof TareMemoryRef.Type;

export const TareMemoryArchiveInput = Schema.Struct({
  name: TareMemoryName,
  reason: Schema.String.check(Schema.isMaxLength(2000)),
});
export type TareMemoryArchiveInput = typeof TareMemoryArchiveInput.Type;

export const TareProposalId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{4,64}$/));

export const TareProposalRef = Schema.Struct({ id: TareProposalId });
export type TareProposalRef = typeof TareProposalRef.Type;

export const TareProposalReviseInput = Schema.Struct({
  id: TareProposalId,
  text: Schema.String.check(Schema.isMaxLength(4000)),
  notes: Schema.String.check(Schema.isMaxLength(2000)),
});
export type TareProposalReviseInput = typeof TareProposalReviseInput.Type;

export const TareProposalRejectInput = Schema.Struct({
  id: TareProposalId,
  reason: Schema.String.check(Schema.isMaxLength(2000)),
});
export type TareProposalRejectInput = typeof TareProposalRejectInput.Type;

export class TareLibraryError extends Schema.TaggedError<TareLibraryError>()("TareLibraryError", {
  operation: Schema.String,
  reason: Schema.Literals(["not-found", "invalid", "conflict", "decided", "io"]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

export const isTareLibraryError = Schema.is(TareLibraryError);
