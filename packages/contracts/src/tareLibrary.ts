import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";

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

/**
 * What a trait says about the developer: something they keep correcting, how they want work
 * done, or how they decide and what is theirs to decide. A trait is a universal preference that
 * is always on; the journal marks it with the tag `trait:<kind>`.
 */
export const TareTraitKind = Schema.Literals(["correction", "preference", "decision"]);
export type TareTraitKind = typeof TareTraitKind.Type;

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
  /** The project's own `.tare/memory` folder, when the entry is kept there as well. */
  repoFolder: Schema.optional(Schema.String),
  /** Set on a preference that is a trait of the developer, true in every project. */
  trait: Schema.optional(TareTraitKind),
  /** Names of the entries its body links to with `[[name]]`, and of those that link to it. */
  links: Schema.Array(Schema.String),
  backlinks: Schema.Array(Schema.String),
});
export type TareMemoryEntry = typeof TareMemoryEntry.Type;

/**
 * How many conversations must show a thing before tare saves it without being asked. Below it a
 * proposal, lesson or skill draft is held in the Library and asks nothing of the developer.
 */
export const TARE_MEMORY_SIGHTINGS = 3;

/** True for a count still short of `TARE_MEMORY_SIGHTINGS`. A server that sends none holds nothing back. */
export const tareSeenTooFew = (sightings: number | undefined) =>
  sightings !== undefined && sightings < TARE_MEMORY_SIGHTINGS;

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

/**
 * What a card asks. `link` is never raised by a session: tare works it out from two findings
 * about the same thing, `target` gaining a `[[text]]` link when it is kept.
 */
export const TareProposalCardKind = Schema.Literals([...TareProposalKind.literals, "link"]);
export type TareProposalCardKind = typeof TareProposalCardKind.Type;

export const TareProposal = Schema.Struct({
  id: Schema.String,
  kind: TareProposalCardKind,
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
  /** Set when keeping it saves a trait; `excerpt` then holds its quotes (`tareTraitQuotes`). */
  trait: Schema.optional(TareTraitKind),
  /** How many conversations have raised it. */
  sightings: Schema.optional(Schema.Number),
});
export type TareProposal = typeof TareProposal.Type;

/**
 * A new finding or preference not yet seen often enough to be saved: it waits in the Library and
 * holds nobody up. A contest or a supersede changes something already saved, so it always asks.
 */
export const tareProposalIsQuiet = (proposal: Pick<TareProposal, "kind" | "sightings">) =>
  (proposal.kind === "finding" || proposal.kind === "preference") &&
  tareSeenTooFew(proposal.sightings);

/**
 * What to show for a project's filing name: the title of the one app project in that repository,
 * where it differs. Display only: entries are filed, filtered and sent back under the filing name.
 */
export const TareProjectTitles = Schema.Record(Schema.String, Schema.String);
export type TareProjectTitles = typeof TareProjectTitles.Type;

export const TareMemoryList = Schema.Struct({
  entries: Schema.Array(TareMemoryEntry),
  proposals: Schema.Array(TareProposal),
  projectTitles: Schema.optional(TareProjectTitles),
});
export type TareMemoryList = typeof TareMemoryList.Type;

/** One entry conversations or the developer touched lately; a time is null outside the window. */
export const TareMemoryActivityEntry = Schema.Struct({
  name: Schema.String,
  /** Unix milliseconds it was last put in front of a conversation. */
  readAt: Schema.NullOr(Schema.Number),
  /** Unix milliseconds its file was last written: saved, kept, confirmed or edited. */
  writtenAt: Schema.NullOr(Schema.Number),
});
export type TareMemoryActivityEntry = typeof TareMemoryActivityEntry.Type;

/**
 * Which memory was read or written within `windowMs` of `at`, the server's clock, so a client
 * works out ages without trusting its own. Entries with neither are left out.
 */
export const TareMemoryActivity = Schema.Struct({
  at: Schema.Number,
  windowMs: Schema.Number,
  entries: Schema.Array(TareMemoryActivityEntry),
});
export type TareMemoryActivity = typeof TareMemoryActivity.Type;

/**
 * What tare's memory needs from the developer, as the Python's `tare memory: …` attention line
 * counts it (`attention.counts`, less `stale`, which needs git): proposals that need a decision
 * (`tareProposalNeedsYou`), and live entries due to be looked at again.
 */
export const TareMemoryAttention = Schema.Struct({
  proposals: Schema.Number,
  due: Schema.Number,
  /** Unix seconds the longest-waiting proposal was raised; null when none waits. */
  oldestProposalAt: Schema.NullOr(Schema.Number),
  /** `YYYY-MM-DD` the longest-overdue entry was due; null when none is. */
  oldestDue: Schema.NullOr(Schema.String),
});
export type TareMemoryAttention = typeof TareMemoryAttention.Type;

/**
 * What the brain holds for one place and how much of it is read. A count the brain's files cannot
 * give is null, which is not the same as none.
 */
export const TareCoverageRow = Schema.Struct({
  kind: Schema.Literals(["project", "everywhere", "tools"]),
  /** A project's name: its repository's, or its own when no repository could be found for it. */
  name: Schema.String,
  /** Every name its entries and proposals are filed under, `name` first. Empty unless a project. */
  names: Schema.Array(Schema.String),
  /** Findings and preferences in force. */
  held: Schema.Number,
  /** Of those, the ones saved in the last 7 days; null when one of them carries no usable date. */
  added7d: Schema.NullOr(Schema.Number),
  /** Of those, the ones put in front of a prompt in the last 30 days. */
  read30d: Schema.NullOr(Schema.Number),
  /** Of those, the ones never put in front of a prompt; null when the record does not go back far enough. */
  neverRead: Schema.NullOr(Schema.Number),
  /** Proposals waiting on the developer. */
  proposals: Schema.Number,
});
export type TareCoverageRow = typeof TareCoverageRow.Type;

export const TareCoverage = Schema.Struct({
  rows: Schema.Array(TareCoverageRow),
  projectTitles: Schema.optional(TareProjectTitles),
});
export type TareCoverage = typeof TareCoverage.Type;

/** A link tare suggests is its own guess: like a quiet proposal it waits in the Library. */
export const tareProposalNeedsYou = (proposal: Pick<TareProposal, "kind" | "sightings">) =>
  proposal.kind !== "link" && !tareProposalIsQuiet(proposal);

export function tareMemoryAttention(list: {
  readonly entries: ReadonlyArray<
    Pick<TareMemoryEntry, "status" | "supersededBy" | "due" | "reviewBy">
  >;
  readonly proposals: ReadonlyArray<Pick<TareProposal, "at" | "kind" | "sightings">>;
}): TareMemoryAttention {
  const waiting = list.proposals.filter(tareProposalNeedsYou);
  let due = 0;
  let oldestDue: string | null = null;
  for (const entry of list.entries) {
    if (!entry.due || entry.status === "archived" || entry.supersededBy !== null) continue;
    due += 1;
    if (oldestDue === null || entry.reviewBy < oldestDue) oldestDue = entry.reviewBy;
  }
  let oldestProposalAt: number | null = null;
  for (const proposal of waiting) {
    if (oldestProposalAt === null || proposal.at < oldestProposalAt) oldestProposalAt = proposal.at;
  }
  return { proposals: waiting.length, due, oldestProposalAt, oldestDue };
}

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

export const TareSkillRunsInput = Schema.Struct({
  /** A `TareSkill.id`. */
  id: Schema.String.check(Schema.isMaxLength(400)),
});
export type TareSkillRunsInput = typeof TareSkillRunsInput.Type;

/**
 * One call of a skill or agent that a Claude Code transcript shows. tare records that it was
 * called and where, not how the session went afterwards, so a run carries no outcome.
 */
export const TareSkillRun = Schema.Struct({
  /** The transcript's timestamp; null when the record had none. */
  at: Schema.NullOr(Schema.String),
  /** The folder the session ran in, by name. */
  project: Schema.String,
});
export type TareSkillRun = typeof TareSkillRun.Type;

/** The newest few runs of one skill; the count and the last run are on its `TareSkill`. */
export const TareSkillRuns = Schema.Struct({ runs: Schema.Array(TareSkillRun) });
export type TareSkillRuns = typeof TareSkillRuns.Type;

export const TareLibraryListInput = Schema.Struct({});
export type TareLibraryListInput = typeof TareLibraryListInput.Type;

export const TareMemoryRef = Schema.Struct({ name: TareMemoryName });
export type TareMemoryRef = typeof TareMemoryRef.Type;

export const TareMemoryArchiveInput = Schema.Struct({
  name: TareMemoryName,
  reason: Schema.String.check(Schema.isMaxLength(2000)),
});
export type TareMemoryArchiveInput = typeof TareMemoryArchiveInput.Type;

/** A link from one finding to another, by their names. */
export const TareMemoryLinkInput = Schema.Struct({ from: TareMemoryName, to: TareMemoryName });
export type TareMemoryLinkInput = typeof TareMemoryLinkInput.Type;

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

/** The tag that marks a project's orchestrator: its general conversation, tied to no ticket. */
export const TARE_ORCHESTRATOR_THREAD_TAG = "orchestrator";

/**
 * Whether a conversation is its project's orchestrator. The tag alone does not say: conversations
 * an orchestrator started before the tag stopped being handed down still carry it, so the
 * orchestrator is the tagged one with no parent.
 */
export const isTareOrchestratorThread = (thread: {
  readonly tags?: ReadonlyArray<string> | undefined;
  readonly lineage?: { readonly parentThreadId?: string | null | undefined } | undefined;
}): boolean =>
  thread.tags?.includes(TARE_ORCHESTRATOR_THREAD_TAG) === true &&
  (thread.lineage?.parentThreadId ?? null) === null;

/** How long a conversation may sit unsettled with nothing running before it counts as quiet. */
export const TARE_TICKET_STALLED_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a ticket in progress has stalled: it has conversations, none of them is at work or
 * waiting on the developer, and each is settled or has been quiet for a day. Clients mark such a
 * ticket and the orchestrator's brief lists it, so both read it from here.
 */
export const isTareTicketStalled = (
  conversations: ReadonlyArray<{
    /** At work, or waiting on the developer. */
    readonly active: boolean;
    readonly settled: boolean;
    readonly updatedAtMs: number;
  }>,
  nowMs: number,
): boolean =>
  conversations.length > 0 &&
  conversations.every(
    (conversation) =>
      !conversation.active &&
      (conversation.settled || nowMs - conversation.updatedAtMs >= TARE_TICKET_STALLED_AFTER_MS),
  );

/** tare's autonomy dial (`swarm.autonomy.LEVELS`): how far a conversation carries on unasked. */
export const TareAutonomyLevel = Schema.Literals(["normal", "medium", "high"]);
export type TareAutonomyLevel = typeof TareAutonomyLevel.Type;

/**
 * Set in the conversation itself (`/autonomy`), its project's dial, the dial every conversation
 * with no project follows, or neither.
 */
export const TareAutonomySource = Schema.Literals(["own", "project", "dial", "none"]);
export type TareAutonomySource = typeof TareAutonomySource.Type;

export const TareAutonomyThreadInput = Schema.Struct({ threadId: ThreadId });
export type TareAutonomyThreadInput = typeof TareAutonomyThreadInput.Type;

export const TareAutonomySetDialInput = Schema.Struct({
  /** The conversation the dial was turned from; it joins the dial if it had not yet. */
  threadId: ThreadId,
  level: TareAutonomyLevel,
});
export type TareAutonomySetDialInput = typeof TareAutonomySetDialInput.Type;

export const TareAutonomyState = Schema.Struct({
  /** False when nothing acts on a level: Tare3's supervisor is off and tare's hook is not registered. */
  installed: Schema.Boolean,
  /** Tare3's own supervisor acts on this conversation, whichever provider runs it. */
  native: Schema.optional(Schema.Boolean),
  /**
   * Tare3's supervisor is working out what to do about this conversation's last stop, which can
   * take a couple of minutes while the conversation looks idle. Absent when it is not.
   */
  deciding: Schema.optional(Schema.Boolean),
  /** The level this conversation's project carries on at, which is what the control turns. */
  dial: TareAutonomyLevel,
  /** The level this conversation carries on at; null where only tare's hook acts and has not met it. */
  thread: Schema.NullOr(
    Schema.Struct({
      level: TareAutonomyLevel,
      from: TareAutonomySource,
    }),
  ),
});
export type TareAutonomyState = typeof TareAutonomyState.Type;
