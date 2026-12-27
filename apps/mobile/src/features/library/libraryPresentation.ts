import {
  formatTareLibraryDay,
  tareMemoryRowLine,
  tareSkillKind,
  tareSkillUse,
  tareWhere,
  type TareMemoryRow,
} from "@t3tools/client-runtime/state/tare-library";
import type { TareMemoryView } from "@t3tools/client-runtime/state/tare-memory";
import { tareSkillRowLine, tareSkillRunsLine } from "@t3tools/client-runtime/state/tare-skill-runs";
import type { TareProjectTitles, TareSkill } from "@t3tools/contracts/tareLibrary";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";

export type LibraryView = "memory" | "pages" | "skills" | "learning" | "you";

/**
 * Where the Library tab is, kept outside the screen so a command can open the tab on a view.
 * `coverage` shows the coverage table in the memory list's place; `searchFocus` asks the screen
 * to put the caret in its search field, once.
 */
export const libraryPlaceAtom = Atom.make<{
  readonly view: LibraryView;
  readonly coverage: boolean;
  readonly searchFocus: boolean;
}>({ view: "memory", coverage: false, searchFocus: false }).pipe(Atom.keepAlive);

/** The Memory view's filter, kept outside the screen so Needs you can open the tab on one. */
export const libraryMemoryViewAtom = Atom.make<TareMemoryView>({ kind: "all" }).pipe(
  Atom.keepAlive,
);

export type LibraryPageParams = {
  readonly environmentId: string;
  /** A page key from `tareMemoryPages`: `project:<name>`, `tool:<name>`, `everywhere` or `you`. */
  readonly page: string;
};

export type LibraryLearningParams = {
  readonly environmentId: string;
  /** A row key from `tareLearningRows`, `lesson:<number>` or `draft:<name>`: the row read first. */
  readonly item?: string;
};

export type LibraryMemoryParams = {
  readonly environmentId: string;
  /** A row key from `tareMemoryRows`: `entry:<name>` or `proposal:<id>`. A trait's page takes the same. */
  readonly item: string;
};

/** A Library page that is about one machine's memory as a whole. */
export type LibraryEnvironmentParams = {
  readonly environmentId: string;
};

export type LibrarySkillParams = {
  readonly environmentId: string;
  readonly skillId: string;
};

export function useLibraryDay() {
  const locale = useFormattingLocale();
  return (day: string) => formatTareLibraryDay(day, locale);
}

/** Where an entry or proposal is put in front of a prompt. */
export function useWhere(titles: TareProjectTitles | undefined) {
  const m = useMessages();
  return (scope: string, projects: ReadonlyArray<string>, tools: ReadonlyArray<string>) =>
    tareWhere(scope, projects, tools, m, titles);
}

/** The second line of a Memory row: where it applies, why it is listed, and how much it is used. */
export function useMemoryRowLine(titles: TareProjectTitles | undefined) {
  const m = useMessages();
  const locale = useFormattingLocale();
  return (row: TareMemoryRow) => tareMemoryRowLine(row, m, locale, titles);
}

export function useSkillKind() {
  const m = useMessages();
  return (skill: TareSkill) => tareSkillKind(skill, m);
}

/** How often lookup offered a skill and Claude then used it; empty when it was never offered. */
export function useSkillUse() {
  const m = useMessages();
  return (skill: TareSkill, indexed: boolean) => tareSkillUse(skill, indexed, m);
}

/** How often a skill ran and when it last did; empty when tare has no index. */
export function useSkillRunsLine() {
  const m = useMessages();
  const locale = useFormattingLocale();
  return (skill: TareSkill, indexed: boolean) => tareSkillRunsLine(skill, indexed, m, locale);
}

/** A skill row's use: its runs and the last one; empty for a skill with no run on record. */
export function useSkillRowLine() {
  const m = useMessages();
  const locale = useFormattingLocale();
  return (skill: TareSkill, indexed: boolean) => tareSkillRowLine(skill, indexed, m, locale);
}
