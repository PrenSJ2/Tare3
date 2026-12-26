import type { TareSkill } from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  sortTareSkills,
  tareSkillRunRows,
  tareSkillRunsLine,
  tareSkillSortFromKey,
} from "./tareSkillRuns.ts";

const skill = (name: string, patch: Partial<TareSkill> = {}): TareSkill => ({
  id: `skill:${name}`,
  name,
  kind: "skill",
  origin: "user",
  plugin: null,
  state: "live",
  description: "",
  path: `/home/.claude/skills/${name}/SKILL.md`,
  draftedByTare: false,
  offered: 0,
  usedAfterOffer: 0,
  invocations: 0,
  lastUsed: null,
  needsFix: false,
  ...patch,
});

describe("tare skill runs", () => {
  const skills = [
    skill("unused-b"),
    skill("old-and-busy", { invocations: 40, lastUsed: "2026-10-01T08:00:00.000Z" }),
    skill("unused-a"),
    skill("fresh", { invocations: 2, lastUsed: "2026-12-20T08:00:00.000Z" }),
    skill("tied", { invocations: 2, lastUsed: "2026-11-05T08:00:00.000Z" }),
  ];
  const names = (sorted: ReadonlyArray<TareSkill>) => sorted.map((each) => each.name);

  it("sorts by runs and by last run, with skills that have no run on record last", () => {
    expect(sortTareSkills(skills, "attention")).toBe(skills);
    expect(names(sortTareSkills(skills, "most-used"))).toEqual([
      "old-and-busy",
      "fresh",
      "tied",
      "unused-a",
      "unused-b",
    ]);
    expect(names(sortTareSkills(skills, "last-used"))).toEqual([
      "fresh",
      "tied",
      "old-and-busy",
      "unused-a",
      "unused-b",
    ]);
    expect(tareSkillSortFromKey("last-used")).toBe("last-used");
    expect(tareSkillSortFromKey("anything")).toBe("attention");
  });

  it("says no run is on record rather than a count of none, and nothing without an index", () => {
    expect(tareSkillRunsLine(skills[1]!, true, mSource, "en-GB")).toBe(
      "40 runs · last run 1 Oct 2026",
    );
    expect(
      tareSkillRunsLine(skill("once", { invocations: 1, lastUsed: null }), true, mSource),
    ).toBe("1 run");
    expect(tareSkillRunsLine(skills[0]!, true, mSource)).toBe("No runs recorded");
    expect(tareSkillRunsLine(skills[1]!, false, mSource)).toBe("");
  });

  it("lists the newest five runs, newest first, with the day and the project", () => {
    const runs = [
      { at: null, project: "undated" },
      ...[1, 2, 3, 4, 5, 6].map((day) => ({
        at: `2026-12-0${day}T09:00:00.000Z`,
        project: `project-${day}`,
      })),
    ];
    expect(
      tareSkillRunRows(runs, mSource, "en-GB").map((row) => `${row.day} ${row.project}`),
    ).toEqual([
      "6 Dec 2026 project-6",
      "5 Dec 2026 project-5",
      "4 Dec 2026 project-4",
      "3 Dec 2026 project-3",
      "2 Dec 2026 project-2",
    ]);
    expect(tareSkillRunRows([runs[0]!], mSource)).toEqual([
      { key: "0:", day: "No date", project: "undated" },
    ]);
  });
});
