// oxlint-disable effecttsgo/global-date -- relative labels default to the wall clock.
import type { TareSkill, TareSkillRun } from "@t3tools/contracts/tareLibrary";
import { msg, part, plural, type M } from "gt-i18n";

import { formatRelativeElapsed } from "../relativeTime.ts";
import { formatTareLibraryDay } from "./tareLibrary.ts";

/** The Skills list's order: what needs the developer first, or by how much each was run. */
export type TareSkillSort = "attention" | "most-used" | "last-used";

export const TARE_SKILL_SORTS: ReadonlyArray<TareSkillSort> = [
  "attention",
  "most-used",
  "last-used",
];

export const tareSkillSortFromKey = (key: string | undefined): TareSkillSort =>
  key === "most-used" || key === "last-used" ? key : "attention";

export function tareSkillSortLabel(sort: TareSkillSort, resolve: M): string {
  return sort === "most-used"
    ? resolve(msg({ context: "sort order of a list of skills" })`Most used`)
    : sort === "last-used"
      ? resolve(msg({ context: "sort order of a list of skills" })`Last used`)
      : resolve(msg({ context: "sort order of a list of skills" })`Needs attention first`);
}

const newestFirst = (a: string | null, b: string | null) =>
  (b ?? "") > (a ?? "") ? 1 : (b ?? "") < (a ?? "") ? -1 : 0;

/**
 * `skills` in the order asked for; "attention" is the order they came in. A skill with no run on
 * record goes after every one that has, by name.
 */
export function sortTareSkills(
  skills: ReadonlyArray<TareSkill>,
  sort: TareSkillSort,
): ReadonlyArray<TareSkill> {
  if (sort === "attention") return skills;
  return [...skills].sort(
    (a, b) =>
      (sort === "most-used" ? b.invocations - a.invocations : 0) ||
      newestFirst(a.lastUsed, b.lastUsed) ||
      b.invocations - a.invocations ||
      a.name.localeCompare(b.name),
  );
}

/**
 * A sorted list as a phone shows it: shelved skills are many and rarely wanted, so they are held
 * back until asked for, and `shelved` says how many were.
 */
export function tareSkillsInOrder(
  skills: ReadonlyArray<TareSkill>,
  sort: TareSkillSort,
  withShelved: boolean,
): { readonly skills: ReadonlyArray<TareSkill>; readonly shelved: number } {
  const shown = withShelved ? skills : skills.filter((skill) => skill.state !== "shelved");
  return { skills: sortTareSkills(shown, sort), shelved: skills.length - shown.length };
}

/**
 * How often a skill ran and when it last did, for a list row and the head of its detail; empty
 * when tare has no index. tare counts runs from the Claude Code transcripts still on the machine,
 * so a skill with none is one with no run on record, which is not the same as never run.
 */
export function tareSkillRunsLine(
  skill: TareSkill,
  indexed: boolean,
  resolve: M,
  locale?: string,
): string {
  if (!indexed) return "";
  if (skill.invocations <= 0) return resolve(msg("No runs recorded"));
  const count = resolve(
    msg`${plural(
      { count: skill.invocations },
      {
        one: part`${{ count: skill.invocations }} run`,
        other: part`${{ count: skill.invocations }} runs`,
      },
    )}`,
  );
  if (!skill.lastUsed) return count;
  const day = formatTareLibraryDay(skill.lastUsed.slice(0, 10), locale);
  return `${count} · ${resolve(msg`last run ${{ day }}`)}`;
}

/** A list row's use: its runs and the last one. A skill with no run on record says nothing. */
export function tareSkillRowLine(
  skill: TareSkill,
  indexed: boolean,
  resolve: M,
  locale?: string,
): string {
  return skill.invocations <= 0 ? "" : tareSkillRunsLine(skill, indexed, resolve, locale);
}

const DAY_MS = 86_400_000;

/**
 * When a skill last ran, short enough for a column: "4d ago" within a month, the day after that;
 * "" when no run is on record.
 */
export function tareSkillLastRun(
  skill: Pick<TareSkill, "lastUsed">,
  resolve: M,
  nowMs: number = Date.now(),
  locale?: string,
): string {
  const { lastUsed } = skill;
  if (lastUsed === null) return "";
  const atMs = Date.parse(lastUsed);
  if (Number.isNaN(atMs)) return "";
  const elapsedMs = Math.max(0, nowMs - atMs);
  return elapsedMs < 30 * DAY_MS
    ? formatRelativeElapsed(elapsedMs, resolve).label
    : formatTareLibraryDay(lastUsed.slice(0, 10), locale);
}

/** What "offered" and "used" count, under a skill's offers. */
export function tareSkillOffersNote(resolve: M): string {
  return resolve(
    msg(
      "Offered is how often tare suggested it to Claude for a task. Used is how often Claude then opened it.",
    ),
  );
}

/** How many of a skill's runs its detail lists. */
export const TARE_SKILL_RUNS_SHOWN = 5;

export interface TareSkillRunRow {
  readonly key: string;
  readonly day: string;
  readonly project: string;
}

/** The newest few of `runs`, newest first, as the rows a skill's detail lists. */
export function tareSkillRunRows(
  runs: ReadonlyArray<TareSkillRun>,
  resolve: M,
  locale?: string,
): ReadonlyArray<TareSkillRunRow> {
  return [...runs]
    .sort((a, b) => newestFirst(a.at, b.at))
    .slice(0, TARE_SKILL_RUNS_SHOWN)
    .map((run, index) => ({
      key: `${index}:${run.at ?? ""}`,
      day:
        run.at === null
          ? resolve(msg({ context: "a run whose date was not recorded" })`No date`)
          : formatTareLibraryDay(run.at.slice(0, 10), locale),
      project: run.project,
    }));
}

/** What the run history is made from and leaves out, under a skill's runs. */
export function tareSkillRunsNote(resolve: M): string {
  return resolve(
    msg(
      "Counted from the Claude Code transcripts still on this machine. tare records that it ran, not how the session went.",
    ),
  );
}
