/**
 * The developer as tare knows them in every project: the profile composed from the traits they
 * kept, which the orchestrator and the supervisor are given, and the per-repository profiles
 * that win over it. Tare3's own; the Python tare has no such layer.
 */
import { TARE_TRAIT_ORDER, TARE_YOU_PROFILE_BUDGET } from "@t3tools/contracts/tare/you";
import { type TareTraitKind } from "@t3tools/contracts/tareLibrary";

import * as Format from "./format.ts";

/** What the profile needs of an entry; `TareMemoryEntry` is one. */
export interface YouProfileEntry {
  readonly name: string;
  readonly trait?: TareTraitKind | null | undefined;
  readonly status: string;
  readonly supersededBy: string | null;
  readonly body: string;
  /** `YYYY-MM-DD` it was kept, or the `YYYY-MM` it was learned. */
  readonly savedOn: string | null;
}

export interface YouProfile {
  /** Empty when no trait is kept. */
  readonly text: string;
  readonly shown: number;
  readonly omitted: number;
}

const HEADINGS: Record<TareTraitKind, string> = {
  correction: "What they keep correcting:",
  decision: "How they decide, and what is theirs to decide:",
  preference: "How they want work done:",
};

/** One trait's line never takes more than this of the budget. */
const LINE_CHARS = 300;

const firstLine = (body: string) =>
  Format.collapse(body.split("\n").find((line) => Format.strip(line) !== "") ?? "");

const render = (
  groups: ReadonlyArray<readonly [TareTraitKind, ReadonlyArray<string>]>,
  omitted: number,
) =>
  [
    ...groups
      .filter(([, lines]) => lines.length > 0)
      .map(([kind, lines]) => [HEADINGS[kind], ...lines.map((line) => `- ${line}`)].join("\n")),
    ...(omitted > 0
      ? [`(${omitted} more ${omitted === 1 ? "is" : "are"} left out to keep this short.)`]
      : []),
  ].join("\n\n");

/**
 * The kept, active, not superseded traits as one block of at most `budget` characters: grouped
 * by kind, newest first. Past the budget the oldest line of the largest group goes first.
 */
export function youProfile(
  entries: ReadonlyArray<YouProfileEntry>,
  budget = TARE_YOU_PROFILE_BUDGET,
): YouProfile {
  const groups = TARE_TRAIT_ORDER.map((kind) => {
    const lines = entries
      .filter((e) => e.trait === kind && e.status === "active" && e.supersededBy === null)
      .map((e) => ({ name: e.name, savedOn: e.savedOn ?? "", line: firstLine(e.body) }))
      .filter((e) => e.line !== "")
      .toSorted((a, b) =>
        a.savedOn === b.savedOn ? (a.name < b.name ? -1 : 1) : a.savedOn < b.savedOn ? 1 : -1,
      )
      .map((e) => (e.line.length > LINE_CHARS ? `${e.line.slice(0, LINE_CHARS - 1)}…` : e.line));
    return [kind, lines] as [TareTraitKind, string[]];
  });
  let omitted = 0;
  let text = render(groups, omitted);
  while (text.length > budget) {
    // Ties go to the later group, so corrections are the last to lose a line.
    const largest = groups.reduce((a, b) => (b[1].length >= a[1].length ? b : a));
    if (largest[1].length === 0) return { text: "", shown: 0, omitted };
    largest[1].pop();
    omitted += 1;
    text = render(groups, omitted);
  }
  return { text, shown: groups.reduce((count, [, lines]) => count + lines.length, 0), omitted };
}

/** `youProfile` over the brain's parsed preferences (`TareMemory.entries`). */
export const youProfileOfPreferences = (
  preferences: ReadonlyArray<Format.Preference>,
  budget?: number,
): YouProfile =>
  youProfile(
    preferences.map((item) => ({ ...item, savedOn: item.accepted || item.learned || null })),
    budget,
  );

/**
 * A profile's text held to the budget where it is put in front of a model, whoever composed it:
 * whole lines only.
 */
export function fitYouProfile(text: string, budget = TARE_YOU_PROFILE_BUDGET): string {
  const whole = Format.strip(text);
  if (whole.length <= budget) return whole;
  const cut = whole.lastIndexOf("\n", budget);
  return Format.strip(whole.slice(0, cut > 0 ? cut : budget));
}

/**
 * Whether a folder is a temp, pytest or scratch one, whose sessions and profile say nothing
 * about how the developer works. Takes a path, or a persona's file name (the path with `/` and
 * `.` turned to `-`), where only the unmistakable forms can be told.
 */
export function isThrowawayFolder(folder: string): boolean {
  const segments = folder
    .toLowerCase()
    .split(/[\\/]+/)
    .filter(Boolean);
  if (segments.some((s) => s === "tmp" || s === "temp" || s === "scratch" || s === "scratchpad")) {
    return true;
  }
  const slug = segments.join("-").replaceAll(".", "-");
  return (
    /^(?:private-)?(?:tmp|var-folders|var-tmp)(?:-|$)/.test(slug) ||
    /(?:^|-)pytest-(?:of-|\d)/.test(slug) ||
    /(?:^|-)scratchpad(?:-|$)/.test(slug)
  );
}

export interface PersonaHeader {
  readonly name: string;
  readonly builtOn: string | null;
  readonly replies: number | null;
}

/** What a per-repository profile's header says of it (`persona.build` writes it); null fields when edited away. */
export function personaHeader(text: string): PersonaHeader | null {
  const name = /^# How (.+) is worked on -- autonomy profile[ \t]*$/m.exec(text)?.[1]?.trim();
  if (!name) return null;
  const built = /^Built (\d{4}-\d{2}-\d{2}) from (\d+) of your replies\b/m.exec(text);
  return {
    name,
    builtOn: built?.[1] ?? null,
    replies: built ? Number(built[2]) : null,
  };
}
