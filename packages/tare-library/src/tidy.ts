/**
 * The tidy-up of what tare saved with nobody asked: which saved entries say the same thing, and
 * which of each pair stays. Nothing here reads a model; two entries are the same by their words.
 */
import * as Links from "./links.ts";
import * as Memlint from "./memlint.ts";

/**
 * Word overlap at which two saved entries are one. Well above the 0.6 a proposal is held back at:
 * a proposal that is wrongly held only waits, a saved entry that is wrongly merged stops applying.
 */
export const TIDY_SAME = 0.85;

/** How long an archived entry keeps a proposal that says the same from being saved unasked. */
export const READD_GUARD_MS = 14 * 24 * 60 * 60_000;

export const DAY_MS = 24 * 60 * 60_000;

// A file is written a moment before the decision that records it is dated.
const WRITE_SLACK_MS = 60_000;

/** Whether nothing has written the file since tare last did: nobody has edited it by hand. */
export const untouchedSince = (modifiedMs: number, tareWroteMs: number) =>
  modifiedMs <= tareWroteMs + WRITE_SLACK_MS;

export interface TidyEntry {
  /** The file name without `.md`. */
  readonly name: string;
  readonly kind: "finding" | "preference";
  readonly trait: string | null;
  readonly scope: string;
  readonly projects: ReadonlyArray<string>;
  readonly tools: ReadonlyArray<string>;
  /** The claim: the body's first paragraph. */
  readonly text: string;
  /** Times it was put in front of a prompt. */
  readonly uses: number;
  /** Unix milliseconds it was saved, or its file was last written when no decision dates it. */
  readonly savedAtMs: number;
  /** tare saved it unasked and nothing has written it since. Any other entry is the developer's. */
  readonly own: boolean;
}

export interface TidyMerge {
  readonly keep: TidyEntry;
  readonly drop: TidyEntry;
}

const names = (values: ReadonlyArray<string>) =>
  values.map((value) => value.toLowerCase()).toSorted();

// Only entries that apply in exactly the same places can stand in for one another.
const place = (entry: TidyEntry) =>
  JSON.stringify([entry.kind, entry.trait, entry.scope, names(entry.projects), names(entry.tools)]);

/** The developer's first, then the most used, then the oldest. */
const byStanding = (a: TidyEntry, b: TidyEntry) =>
  Number(a.own) - Number(b.own) ||
  b.uses - a.uses ||
  a.savedAtMs - b.savedAtMs ||
  (a.name < b.name ? -1 : 1);

/**
 * The pairs to merge. Only an entry of tare's own is ever dropped; one the developer saved or
 * edited can be what a duplicate is merged into, and is then left exactly as it is.
 */
export function planMerges(entries: ReadonlyArray<TidyEntry>): ReadonlyArray<TidyMerge> {
  const groups = new Map<string, TidyEntry[]>();
  for (const entry of entries) {
    const key = place(entry);
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  const merges: TidyMerge[] = [];
  for (const group of groups.values()) {
    const ranked = group
      .toSorted(byStanding)
      .map((entry) => ({
        entry,
        words: Memlint.words(entry.text),
        negated: Memlint.negated(entry.text),
      }))
      .filter(({ words }) => words.size >= Memlint.MIN_WORDS);
    const dropped = new Set<string>();
    for (const [i, keep] of ranked.entries()) {
      if (dropped.has(keep.entry.name)) continue;
      for (const drop of ranked.slice(i + 1)) {
        if (!drop.entry.own || dropped.has(drop.entry.name)) continue;
        // "Use spaces" and "never use spaces" share every word.
        if (keep.negated !== drop.negated) continue;
        if (Memlint.overlap(keep.words, drop.words) < TIDY_SAME) continue;
        dropped.add(drop.entry.name);
        merges.push({ keep: keep.entry, drop: drop.entry });
      }
    }
  }
  return merges;
}

/** The file text with the other entry's evidence added under its own, ahead of a closing `See also`. */
export function withEvidence(text: string, evidence: string): string {
  const quote = evidence.trim();
  if (!quote || text.includes(quote)) return text;
  const parts = text.trimEnd().split(/\n{2,}/);
  const line = `> Evidence: ${quote}`;
  if (Links.SEE_ALSO.test(parts.at(-1) ?? "")) parts.splice(-1, 0, line);
  else parts.push(line);
  return `${parts.join("\n\n")}\n`;
}
