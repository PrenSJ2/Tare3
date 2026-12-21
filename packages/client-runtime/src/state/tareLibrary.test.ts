import type { TareMemoryEntry, TareProposal, TareSkill } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  filterTareMemoryRows,
  formatTareLibraryDay,
  groupTareMemoryRows,
  groupTareSkills,
  tareMemoryFilterFromKey,
  tareMemoryProjects,
  tareMemoryRows,
} from "./tareLibrary.ts";

const entry = (name: string, patch: Partial<TareMemoryEntry> = {}): TareMemoryEntry => ({
  name,
  kind: "finding",
  path: `/home/.claude/brain/findings/${name}.md`,
  summary: name,
  body: name,
  scope: "project",
  projects: ["tare"],
  tools: [],
  appliesWhen: [],
  status: "active",
  statusNote: "",
  confidence: "verified",
  supersededBy: null,
  evidence: null,
  source: "",
  commit: null,
  savedOn: null,
  lastConfirmed: null,
  reviewBy: "2027-01-01",
  due: false,
  injected: 0,
  injectedRecently: 0,
  ...patch,
});

const proposal = (id: string, patch: Partial<TareProposal> = {}): TareProposal => ({
  id,
  kind: "finding",
  text: `proposal ${id}`,
  at: 0,
  when: [],
  scope: "project",
  projects: ["nearbound"],
  tools: [],
  why: "",
  how: "",
  target: "",
  source: "",
  excerpt: "",
  by: "session",
  duplicateOf: "",
  unsupported: [],
  also: [],
  ...patch,
});

describe("tare library rows", () => {
  const rows = tareMemoryRows({
    entries: [
      entry("settled"),
      entry("archived-one", { status: "archived" }),
      entry("overdue", { due: true }),
      entry("uv", { scope: "universal", projects: [] }),
    ],
    proposals: [proposal("a1")],
  });

  it("puts what needs the developer first, then live entries, then put-away ones", () => {
    expect(rows.map((row) => row.key)).toEqual([
      "proposal:a1",
      "entry:overdue",
      "entry:settled",
      "entry:uv",
      "entry:archived-one",
    ]);
  });

  it("filters by the chips the page shows", () => {
    const keys = (filter: string, query = "") =>
      filterTareMemoryRows(rows, tareMemoryFilterFromKey(filter), query).map((row) => row.key);
    expect(keys("needs-a-look")).toEqual(["proposal:a1", "entry:overdue"]);
    expect(keys("everywhere")).toEqual(["entry:uv"]);
    expect(keys("project:nearbound")).toEqual(["proposal:a1"]);
    expect(keys("all", "settled")).toEqual(["entry:settled"]);
    expect(tareMemoryProjects(rows)).toEqual(["tare", "nearbound"]);
  });
});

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

describe("tare library groups", () => {
  it("splits memory into what is due, what waits, and what tare keeps", () => {
    const rows = tareMemoryRows({
      entries: [
        entry("finding"),
        entry("pref", { kind: "preference" }),
        entry("disputed", { status: "contested" }),
        entry("overdue", { due: true }),
        entry("replaced", { supersededBy: "pref" }),
      ],
      proposals: [proposal("b2")],
    });
    expect(
      groupTareMemoryRows(rows).map((group) => [group.key, group.rows.map((row) => row.key)]),
    ).toEqual([
      ["due", ["entry:disputed", "entry:overdue"]],
      ["waiting", ["proposal:b2"]],
      ["preferences", ["entry:pref"]],
      ["findings", ["entry:finding"]],
      ["set-aside", ["entry:replaced"]],
    ]);
  });

  it("puts skills to fix or decide first and orders used ones by use", () => {
    const groups = groupTareSkills([
      skill("quiet"),
      skill("often", { invocations: 9 }),
      skill("broad", { needsFix: true, invocations: 2 }),
      skill("sometimes", { invocations: 3 }),
      skill("draft", { state: "draft", origin: "draft" }),
      skill("away", { state: "shelved" }),
    ]);
    expect(groups.map((group) => [group.key, group.skills.map((one) => one.name)])).toEqual([
      ["needs-a-fix", ["broad"]],
      ["drafts", ["draft"]],
      ["used-most", ["often", "sometimes"]],
      ["live", ["quiet"]],
      ["shelved", ["away"]],
    ]);
  });
});

describe("tare library days", () => {
  it("writes a day or a month in the reader's locale and leaves anything else as it came", () => {
    expect(formatTareLibraryDay("2026-11-21", "en-US")).toBe("Nov 21, 2026");
    expect(formatTareLibraryDay("2026-11", "en-US")).toBe("Nov 1, 2026");
    expect(formatTareLibraryDay("soon", "en-US")).toBe("soon");
    expect(formatTareLibraryDay("2026-13-01", "en-US")).toBe("2026-13-01");
  });
});
