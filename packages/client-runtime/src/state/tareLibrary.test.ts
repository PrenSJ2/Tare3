import type { TareMemoryEntry, TareProposal } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  filterTareMemoryRows,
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
