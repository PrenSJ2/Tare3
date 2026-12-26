import type { TareMemoryEntry, TareMemoryList } from "@t3tools/contracts/tareLibrary";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  filterTareMemoryPages,
  tareMemoryPageCount,
  tareMemoryPages,
  tareMemoryPageSectionTitle,
  tareMemoryPageTitle,
} from "./tarePages.ts";

const entry = (name: string, patch: Partial<TareMemoryEntry> = {}): TareMemoryEntry => ({
  name,
  kind: "finding",
  path: `/store/${name}.md`,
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

const list: TareMemoryList = {
  entries: [
    entry("deploy-needs-vpn"),
    entry("uv-locks-twice", { scope: "tool", projects: [], tools: ["uv"] }),
    entry("use-uv", { kind: "preference", scope: "universal", projects: [], appliesWhen: ["pip"] }),
  ],
  proposals: [],
};

describe("tare memory pages", () => {
  it("names the pages and headings that have no project or tool of their own", () => {
    const pages = tareMemoryPages(list);
    expect(pages.map((page) => tareMemoryPageTitle(page, mSource))).toEqual(["acme", "uv", "You"]);
    expect(pages.map((page) => tareMemoryPageCount(page, mSource))).toEqual([
      "1 finding",
      "1 finding",
      "1 preference",
    ]);
    expect(
      pages.flatMap((page) =>
        page.sections
          .slice(0, 1)
          .map((section) => tareMemoryPageSectionTitle(page, section, mSource)),
      ),
    ).toEqual(["General", "Everywhere", "Everywhere"]);
  });

  it("finds a page by its name or by the words of a line on it", () => {
    const pages = tareMemoryPages(list);
    const keys = (filter: "all" | "projects" | "tools", query: string) =>
      filterTareMemoryPages(pages, filter, query).map((page) => page.key);
    expect(keys("tools", "")).toEqual(["tool:uv"]);
    expect(keys("all", "vpn deploy")).toEqual(["project:acme"]);
    expect(keys("projects", "locks")).toEqual([]);
  });
});
