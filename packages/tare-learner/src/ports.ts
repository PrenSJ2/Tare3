/**
 * What a learn pass is handed instead of reaching for it: the model, the proposal journal, what
 * memory already holds, and the capability rebuild. The package depends on none of their owners.
 */
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type { Scope } from "@t3tools/tare-library/format";

import type { BuildCounts } from "./state.ts";

export interface AskRequest {
  readonly purpose: "reflect" | "harvest" | "persona";
  /** Its first line is the signature the Python tare knows its own calls by. */
  readonly prompt: string;
  readonly timeoutSeconds: number;
  /** Set for a persona: the repository the profile is about. */
  readonly cwd: string | null;
}

/** One tool-less model call. The reply's text, or `""` when it could not be had. */
export type Ask = (request: AskRequest) => Effect.Effect<string>;

export interface ProposalRequest {
  readonly kind: "finding" | "contest";
  readonly text: string;
  readonly scope: Scope;
  readonly projects: ReadonlyArray<string>;
  readonly tools: ReadonlyArray<string>;
  readonly tags: ReadonlyArray<string>;
  readonly why: string;
  readonly how: string;
  /** A contest's entry. */
  readonly target: string;
  /** The whole id of the session it was drawn from, or a fix commit as `repo@sha`. */
  readonly source: string;
  readonly excerpt: string;
  readonly by: "learner";
  /** Where that session ran, for the proposal's git receipt; null when the transcript did not say. */
  readonly root: string | null;
}

/** File a proposal and return its id; none when it was not filed, which is not an error. */
export type Propose = (request: ProposalRequest) => Effect.Effect<Option.Option<string>>;

export interface KnownEntry {
  readonly kind: "finding" | "preference";
  readonly name: string;
  readonly body: string;
  readonly superseded: boolean;
}

/** A proposal nobody has decided, and every conversation or commit that has raised it. */
export interface KnownPending {
  readonly text: string;
  readonly sources: ReadonlyArray<string>;
}

/** What memory holds now: every entry on disk, and each proposal by its status. */
export interface KnownMemory {
  readonly entries: ReadonlyArray<KnownEntry>;
  readonly pending: ReadonlyArray<KnownPending>;
  readonly rejected: ReadonlyArray<string>;
  /** What every proposal ever filed was drawn from, whatever became of it. */
  readonly sources: ReadonlyArray<string>;
}

export type Known = Effect.Effect<KnownMemory>;

/** The findings most likely to cover `query`, most relevant first. */
export type Recall = (
  query: string,
  limit: number,
) => Effect.Effect<ReadonlyArray<{ readonly name: string; readonly summary: string }>>;

export type RebuildCapabilities = Effect.Effect<BuildCounts, Error>;

export interface LearnerProject {
  readonly name: string;
  readonly path: string;
  /** When a conversation last ran there. */
  readonly lastActiveMs: number;
}

export type YouTraitKind = "correction" | "preference" | "decision";

/** Words the developer typed, the project they typed them in, and the session that holds them. */
export interface YouEvidence {
  readonly project: string;
  readonly quote: string;
  readonly session: string;
}

/** One tool-less model call of the You pass: the reply's text, none when it could not be had. */
export type YouAsk = (prompt: string) => Effect.Effect<Option.Option<string>>;

export interface TraitRequest {
  readonly kind: YouTraitKind;
  readonly text: string;
  /** Verified quotes from two projects or more, typed in `MEMORY_SIGHTINGS` sessions or more. */
  readonly evidence: ReadonlyArray<YouEvidence>;
}

/** File a trait proposal and return its id; none when it was not filed, which is not an error. */
export type ProposeTrait = (request: TraitRequest) => Effect.Effect<Option.Option<string>>;

/** What memory already says of the developer: kept, waiting and rejected, one text each. */
export type KnownTraits = Effect.Effect<ReadonlyArray<string>>;

/**
 * The main checkout a working directory belongs to: a worktree's, or a subfolder's, repository.
 * None when the folder is gone and nothing remembers which repository it was a worktree of.
 */
export type RepositoryOf = (cwd: string) => Effect.Effect<Option.Option<string>>;
