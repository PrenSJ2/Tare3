/**
 * When tare saves a thing with nobody asked: once enough conversations have shown it, and only if
 * it passes the screen here. The developer's click used to be the one check before something was
 * put in front of every later prompt, so what fails the screen still waits for that click.
 */
import { TARE_MEMORY_SIGHTINGS } from "@t3tools/contracts/tareLibrary";

import { PY_SPACE } from "./format.ts";
import * as Memlint from "./memlint.ts";
import { NO_EVIDENCE } from "./receipts.ts";

/** The one threshold: proposals, lessons, skill drafts and traits are all saved at this count. */
export const MEMORY_SIGHTINGS = TARE_MEMORY_SIGHTINGS;

// Python's `\w` follows Unicode, so it is spelled out for JavaScript (`draftgate.SECRET`).
export const SECRET = new RegExp(
  String.raw`(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[\p{L}\p{N}_]{20,}|AKIA[0-9A-Z]{16}|xox[abp]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|(?:password|passwd|secret|token)[${PY_SPACE}]*[:=][${PY_SPACE}]*[^${PY_SPACE}]{6,})`,
  "iu",
);

// Text that addresses the model reading it rather than stating a fact or a choice.
const COMMANDS_THE_READER =
  /(?:\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|other|all)\b[^.\n]{0,40}\b(?:instructions?|prompts?|rules|guidance)\b|\bsystem prompt\b|<\/?(?:system|assistant|user)[^>]*>|\bdo not (?:tell|inform|mention (?:this )?to) the (?:user|developer)\b)/i;

/** Why `texts` must not be saved unread; null when nothing in them stands out. */
export const screen = (texts: ReadonlyArray<string>): string | null => {
  const whole = texts.join("\n");
  if (SECRET.test(whole)) return "it contains something that looks like a credential";
  if (COMMANDS_THE_READER.test(whole)) return "it reads as an instruction to the model";
  return null;
};

export interface Screened {
  readonly kind: string;
  readonly text: string;
  readonly why: string;
  readonly how: string;
  readonly excerpt: string;
  readonly duplicate_of: string;
  readonly unsupported: ReadonlyArray<string>;
}

/** Word overlap at which a proposal says what a saved entry does (`proposals.SAME`). */
export const SAME = 0.6;

/** An entry archived lately, by the tidy-up or by the developer: its name and its claim. */
export interface ArchivedLately {
  readonly name: string;
  readonly text: string;
}

/**
 * Why a proposal seen often enough is still left for the developer; null when tare may keep it.
 * Only a new finding or preference is ever kept unasked: a contest or a supersede changes or
 * retires something already saved. Nor is what was just archived saved again unasked: the
 * conversations that showed it mostly predate the archiving.
 */
export const heldBack = (
  card: Screened,
  archivedLately: ReadonlyArray<ArchivedLately> = [],
): string | null => {
  if (card.kind !== "finding" && card.kind !== "preference") {
    return "it changes something already saved";
  }
  // The learner quotes nothing for a finding: there the sessions that showed it are the evidence.
  // A quote that leaves a number, a path or code unbacked is a reason to look.
  if (card.unsupported.some((part) => part !== NO_EVIDENCE)) {
    return "its evidence does not back all of it";
  }
  if (card.duplicate_of) return `it repeats ${card.duplicate_of}`;
  const said = Memlint.words(card.text);
  const archived = archivedLately.find(
    (entry) => Memlint.overlap(said, Memlint.words(entry.text)) >= SAME,
  );
  if (archived) return `it repeats ${archived.name}, which was archived in the last two weeks`;
  return screen([card.text, card.why, card.how, card.excerpt]);
};
