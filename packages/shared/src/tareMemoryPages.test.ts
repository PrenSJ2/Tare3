import type { TareMemoryEntry } from "@t3tools/contracts/tareLibrary";
import { describe, expect, it } from "vite-plus/test";

import { compileTareMemoryPages, tareMemoryPageMarkdown } from "./tareMemoryPages.ts";

const entry = (name: string, patch: Partial<TareMemoryEntry> = {}): TareMemoryEntry => ({
  name,
  kind: "finding",
  path: `/home/.claude/brain/findings/${name}.md`,
  summary: `${name} holds.`,
  body: `${name} holds.`,
  scope: "project",
  projects: ["acme"],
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
  links: [],
  backlinks: [],
  ...patch,
});

describe("compileTareMemoryPages", () => {
  it("puts only entries in force on a page, each under its project, tool or everywhere", () => {
    const pages = compileTareMemoryPages([
      entry("deploy-needs-vpn", { tools: ["sst"], injected: 3 }),
      entry("tests-use-uv", { tools: ["uv"] }),
      entry("plain-fact"),
      entry("was-archived", { status: "archived" }),
      entry("was-contested", { status: "contested" }),
      entry("was-replaced", { supersededBy: "plain-fact" }),
      entry("cache-hides-outage", { scope: "universal", projects: [] }),
      entry("uv-everywhere", { scope: "tool", projects: [], tools: ["uv"] }),
      entry("use-uv", {
        kind: "preference",
        scope: "universal",
        projects: [],
        appliesWhen: ["pip"],
      }),
    ]);
    expect(pages.map((page) => [page.key, page.count])).toEqual([
      ["project:acme", 3],
      ["everywhere", 1],
      ["tool:sst", 1],
      ["tool:uv", 2],
      ["you", 1],
    ]);
    const acme = pages[0];
    expect(acme?.sections.map((section) => section.heading)).toEqual([null, "sst", "uv"]);
    const named = pages.flatMap((page) =>
      page.sections.flatMap((section) => section.lines.map((line) => line.name)),
    );
    expect(named).not.toContain("was-archived");
    expect(named).not.toContain("was-contested");
    expect(named).not.toContain("was-replaced");
    const uv = pages.find((page) => page.key === "tool:uv");
    expect(uv?.sections.map((section) => section.heading)).toEqual([null, "acme"]);
    expect(pages.at(-1)?.sections[0]?.lines[0]?.when).toEqual(["pip"]);
  });

  it("shows a link from either end, and never one to an entry that is on no page", () => {
    const pages = compileTareMemoryPages([
      entry("first", { body: "See [[second]] and [[gone]] and [[first]]." }),
      entry("second"),
      entry("gone", { status: "archived" }),
    ]);
    const lines = pages[0]?.sections[0]?.lines ?? [];
    expect(lines.map((line) => [line.name, line.seeAlso])).toEqual([
      ["first", ["second"]],
      ["second", ["first"]],
    ]);
  });
});

describe("tareMemoryPageMarkdown", () => {
  it("ends every line with the finding it states and says how many it left out", () => {
    const many = Array.from({ length: 62 }, (_, index) =>
      entry(`fact-${String(index).padStart(2, "0")}`, { due: index === 0 }),
    );
    const [page] = compileTareMemoryPages(many);
    const text = page === undefined ? "" : tareMemoryPageMarkdown(page);
    const lines = text.split("\n").filter((line) => line.startsWith("- "));
    expect(text.startsWith("# Project: acme\n\n## General\n")).toBe(true);
    expect(lines).toHaveLength(60);
    expect(lines[0]).toBe("- fact-00 holds. [fact-00] (review due)");
    expect(lines.every((line) => /\[fact-\d\d\]/.test(line))).toBe(true);
    expect(text.endsWith("2 more are not shown. Search for them with tare_recall.")).toBe(true);
  });
});
