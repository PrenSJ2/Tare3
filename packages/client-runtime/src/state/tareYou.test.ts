import type { TareMemoryEntry, TareProposal, TareTraitKind } from "@t3tools/contracts/tareLibrary";
import { describe, expect, it } from "vite-plus/test";

import {
  isTareTraitTold,
  searchTareYouSections,
  tareTraitProjects,
  tareYouItem,
  tareYouSections,
} from "./tareYou.ts";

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
        entry("disputed", "decision", { status: "contested" }),
        entry("disputed-then-replaced", "decision", {
          status: "contested",
          supersededBy: "corrects",
        }),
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
    // A contested trait is neither told nor put away: it waits to be settled.
    expect(sections.contested.map((t) => t.name)).toEqual(["disputed"]);
    expect(sections.retired.map((t) => t.name)).toEqual([
      "archived",
      "disputed-then-replaced",
      "replaced",
    ]);
    expect([...sections.contested, ...sections.retired].some(isTareTraitTold)).toBe(false);
    expect(sections.kept.flatMap((group) => group.traits).every(isTareTraitTold)).toBe(true);
  });
});

describe("tareYouItem", () => {
  const list = {
    entries: [entry("plain", undefined), entry("corrects", "correction")],
    proposals: [proposal("p1", 1, "decision"), proposal("p2", 2)],
  };

  it("finds a trait or a trait proposal by the key the Memory page uses for it", () => {
    expect(tareYouItem(list, "entry:corrects")).toMatchObject({ kind: "entry" });
    expect(tareYouItem(list, "proposal:p1")).toMatchObject({ kind: "proposal" });
  });

  it("is null for what is no trait, or is gone", () => {
    expect(tareYouItem(list, "entry:plain")).toBeNull();
    expect(tareYouItem(list, "proposal:p2")).toBeNull();
    expect(tareYouItem(list, "proposal:decided")).toBeNull();
  });
});

describe("searchTareYouSections", () => {
  it("keeps the traits whose words or quotes hold every word, and drops emptied groups", () => {
    const sections = tareYouSections({
      entries: [
        entry("tests-first", "correction", { evidence: '[alpha] "run the tests first"' }),
        entry("short-replies", "preference"),
      ],
      proposals: [{ ...proposal("p1", 1, "decision"), excerpt: '[beta] "ask before deleting"' }],
    });
    const found = searchTareYouSections(sections, "ALPHA tests");
    expect(found.kept.map((group) => group.kind)).toEqual(["correction"]);
    expect(found.waiting).toEqual([]);
    expect(searchTareYouSections(sections, "beta").waiting.map((card) => card.id)).toEqual(["p1"]);
    expect(searchTareYouSections(sections, "  ")).toBe(sections);
  });
});

describe("tareTraitProjects", () => {
  it("names each quoted project once, in order", () => {
    expect(tareTraitProjects('[b] "one"\n[a] "two"\n[b] "three"\nno project')).toEqual(["b", "a"]);
  });
});
