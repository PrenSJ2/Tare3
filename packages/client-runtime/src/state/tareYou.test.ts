import type { TareMemoryEntry, TareProposal, TareTraitKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { tareYouSections } from "./tareYou.ts";

const entry = (
  name: string,
  trait: TareTraitKind | undefined,
  more: Partial<TareMemoryEntry> = {},
): TareMemoryEntry => ({
  name,
  kind: "preference",
  path: `/brain/preferences/${name}.md`,
  summary: name,
  body: name,
  scope: "universal",
  projects: [],
  tools: [],
  appliesWhen: [],
  status: "active",
  statusNote: "",
  confidence: null,
  supersededBy: null,
  evidence: null,
  source: "",
  commit: null,
  savedOn: "2026-12-01",
  lastConfirmed: null,
  reviewBy: "2027-12-01",
  due: false,
  injected: 0,
  injectedRecently: 0,
  links: [],
  backlinks: [],
  ...(trait === undefined ? {} : { trait }),
  ...more,
});

const proposal = (id: string, at: number, trait?: TareTraitKind): TareProposal => ({
  id,
  kind: "preference",
  text: id,
  at,
  when: [],
  scope: "universal",
  projects: [],
  tools: [],
  why: "",
  how: "",
  target: "",
  source: "",
  excerpt: "",
  by: "learner",
  duplicateOf: "",
  unsupported: [],
  also: [],
  ...(trait === undefined ? {} : { trait }),
});

describe("tareYouSections", () => {
  it("splits the memory list into waiting proposals, kept traits by kind, and retired ones", () => {
    const sections = tareYouSections({
      entries: [
        entry("plain-preference", undefined),
        entry("pref-old", "preference", { savedOn: "2026-11" }),
        entry("pref-new", "preference", { savedOn: "2026-12-20" }),
        entry("corrects", "correction"),
        entry("archived", "decision", { status: "archived" }),
        entry("replaced", "correction", { supersededBy: "corrects" }),
      ],
      proposals: [
        proposal("b", 20, "decision"),
        proposal("plain", 5),
        proposal("a", 10, "correction"),
      ],
    });
    expect(sections.waiting.map((card) => card.id)).toEqual(["a", "b"]);
    expect(sections.kept.map((group) => [group.kind, group.traits.map((t) => t.name)])).toEqual([
      ["correction", ["corrects"]],
      ["preference", ["pref-new", "pref-old"]],
    ]);
    expect(sections.retired.map((t) => t.name)).toEqual(["archived", "replaced"]);
  });
});
