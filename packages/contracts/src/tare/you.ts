/**
 * What tare has learned about the developer across every project: traits (universal preferences
 * marked with a kind), the profile composed from them for the orchestrator and the supervisor,
 * and the pass that proposes new ones.
 */
import * as Schema from "effect/Schema";

import type { TareTraitKind } from "../tareLibrary.ts";

/** The order traits are grouped in, in the profile and on the You page. */
export const TARE_TRAIT_ORDER: ReadonlyArray<TareTraitKind> = [
  "correction",
  "decision",
  "preference",
];

/** The most characters of profile put in front of a model. */
export const TARE_YOU_PROFILE_BUDGET = 2000;

/** The most characters a proposal's `excerpt` keeps (`proposals.propose` cuts there). */
export const TARE_TRAIT_EXCERPT_CAP = 600;

/** Words the developer typed, and the project they typed them in. */
export interface TareTraitQuote {
  readonly project: string;
  readonly quote: string;
}

const QUOTE_LINE = /^\[([^\]]*)\] "(.*)"$/;
const MIN_QUOTE_CHARS = 24;

const oneLine = (text: string) => text.split(/\s+/).filter(Boolean).join(" ");

/**
 * A trait's quotes as its proposal's `excerpt`: one `[project] "quote"` per line. Long quotes are
 * shortened, and the last lines dropped, so the whole fits `cap` and no line is cut in half.
 */
export function tareTraitExcerpt(
  evidence: ReadonlyArray<TareTraitQuote>,
  cap = TARE_TRAIT_EXCERPT_CAP,
): string {
  let items = evidence
    .map(({ project, quote }) => ({
      project: oneLine(project.replace(/[[\]]/g, " ")),
      quote: oneLine(quote),
    }))
    .filter((item) => item.quote !== "");
  const room = (kept: typeof items) =>
    cap - kept.reduce((used, item) => used + item.project.length + 5, 0) - (kept.length - 1);
  while (items.length > 1 && room(items) < items.length * MIN_QUOTE_CHARS) {
    items = items.slice(0, -1);
  }
  // Shortest first, so what a short quote leaves unused goes to the longer ones.
  const order = items
    .map((_, index) => index)
    .sort((a, b) => items[a]!.quote.length - items[b]!.quote.length);
  const quotes = items.map((item) => item.quote);
  let left = Math.max(0, room(items));
  order.forEach((index, position) => {
    const allowed = Math.floor(left / (order.length - position));
    const quote = quotes[index]!;
    if (quote.length > allowed) {
      quotes[index] = `${quote.slice(0, Math.max(0, allowed - 1)).trimEnd()}…`;
    }
    left -= quotes[index]!.length;
  });
  return items.map((item, index) => `[${item.project}] "${quotes[index]}"`).join("\n");
}

/** The quotes in a trait's `excerpt` or `evidence`. A line in no such form is a quote with no project. */
export function tareTraitQuotes(excerpt: string | null | undefined): ReadonlyArray<TareTraitQuote> {
  return (excerpt ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => {
      const match = QUOTE_LINE.exec(line);
      return match
        ? { project: match[1] ?? "", quote: match[2] ?? "" }
        : { project: "", quote: line };
    });
}

/** A repository whose own profile the supervisor follows where it differs from the You profile. */
export const TareYouProject = Schema.Struct({
  name: Schema.String,
  /** `YYYY-MM-DD` the repository's profile was built; null when its header does not say. */
  builtOn: Schema.NullOr(Schema.String),
  /** How many of the developer's replies it was built from; null when its header does not say. */
  replies: Schema.NullOr(Schema.Number),
});
export type TareYouProject = typeof TareYouProject.Type;

export const TareYouProfile = Schema.Struct({
  /** Exactly what the orchestrator and the supervisor are told; empty when no trait is kept. */
  text: Schema.String,
  chars: Schema.Number,
  budget: Schema.Number,
  /** Traits in `text`, and those left out to stay inside `budget`. */
  shown: Schema.Number,
  omitted: Schema.Number,
  projects: Schema.Array(TareYouProject),
});
export type TareYouProfile = typeof TareYouProfile.Type;

export const TareYouStatus = Schema.Struct({
  running: Schema.Boolean,
  /** Unix seconds the last pass started; null before the first. */
  lastRunAt: Schema.NullOr(Schema.Number),
  /** What the last pass read and filed. */
  sessionsRead: Schema.Number,
  proposed: Schema.Number,
  /** Why the last pass failed; null when it did not. */
  error: Schema.NullOr(Schema.String),
  /** False when there is no model to ask, so a pass can propose nothing. */
  modelAvailable: Schema.Boolean,
});
export type TareYouStatus = typeof TareYouStatus.Type;

export const TareYouInput = Schema.Struct({});
export type TareYouInput = typeof TareYouInput.Type;
