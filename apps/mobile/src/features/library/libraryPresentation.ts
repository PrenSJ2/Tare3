import {
  formatTareLibraryDay,
  tareMemoryRowState,
  type TareMemoryRow,
} from "@t3tools/client-runtime/state/tare-library";
import type { TareSkill } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react-native";

import { useFormattingLocale } from "../../i18n/formattingLocale";

export type LibraryView = "memory" | "skills";

export type LibraryMemoryParams = {
  readonly environmentId: string;
  /** A row key from `tareMemoryRows`: `entry:<name>` or `proposal:<id>`. */
  readonly item: string;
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
export function useWhere() {
  const gt = useGT();
  return (scope: string, projects: ReadonlyArray<string>, tools: ReadonlyArray<string>) =>
    scope === "universal"
      ? gt({ context: "applies in every project" })`Everywhere`
      : scope === "tool"
        ? tools.join(", ") || gt`Wherever its tools are used`
        : projects.join(", ") || gt`One project`;
}

/** The second line of a Memory row: where it applies, why it is listed, and how much it is used. */
export function useMemoryRowLine() {
  const gt = useGT();
  const where = useWhere();
  const day = useLibraryDay();
  return (row: TareMemoryRow) => {
    if (row.kind === "proposal") {
      const { proposal } = row;
      const raised = proposal.also.length + 1;
      return [
        where(proposal.scope, proposal.projects, proposal.tools),
        gt`${plural(
          { count: raised },
          {
            one: part`${{ count: raised }} conversation`,
            other: part`${{ count: raised }} conversations`,
          },
        )}`,
      ].join(" · ");
    }
    const { entry } = row;
    const state = tareMemoryRowState(row);
    const status =
      state === "review-due"
        ? gt`overdue since ${{ day: day(entry.reviewBy) }}`
        : state === "contested"
          ? gt({ context: "memory state, a session saw it fail" })`disputed`
          : state === "superseded"
            ? gt({ context: "memory state, another entry took its place" })`replaced`
            : state === "archived"
              ? gt({ context: "memory state" })`archived`
              : entry.lastConfirmed
                ? gt`confirmed ${{ day: day(entry.lastConfirmed) }}`
                : null;
    const use =
      entry.injectedRecently > 0
        ? gt`${plural(
            { count: entry.injectedRecently },
            {
              one: part`used ${{ count: entry.injectedRecently }} time in 30 days`,
              other: part`used ${{ count: entry.injectedRecently }} times in 30 days`,
            },
          )}`
        : null;
    return [where(entry.scope, entry.projects, entry.tools), status, use]
      .filter((piece) => piece !== null)
      .join(" · ");
  };
}

export function useSkillKind() {
  const gt = useGT();
  return (skill: TareSkill) =>
    skill.state === "draft"
      ? gt`draft by tare`
      : skill.state === "shelved"
        ? gt({ context: "skill state, put away" })`shelved`
        : skill.origin === "plugin"
          ? gt({ context: "skill from a Claude Code plugin" })`plugin`
          : skill.kind === "agent"
            ? gt({ context: "a Claude Code subagent" })`agent`
            : gt({ context: "skill state, Claude can use it" })`live`;
}

/** How often lookup offered a skill and Claude then used it; empty when tare has no index. */
export function useSkillUse() {
  const gt = useGT();
  return (skill: TareSkill, indexed: boolean) => {
    if (!indexed) return "";
    if (skill.offered > 0) {
      return gt`offered ${{ offered: skill.offered }} · used ${{ used: skill.usedAfterOffer }}`;
    }
    return skill.invocations > 0
      ? gt`${plural(
          { count: skill.invocations },
          {
            one: part`used ${{ count: skill.invocations }} time`,
            other: part`used ${{ count: skill.invocations }} times`,
          },
        )}`
      : gt`not used`;
  };
}
