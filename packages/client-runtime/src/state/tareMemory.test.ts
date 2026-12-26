import type { TareMemoryRecalled } from "@t3tools/contracts/tare/memory";
import type { TareMemoryEntry, TareProposal } from "@t3tools/contracts/tareLibrary";
import { describe, expect, it } from "vite-plus/test";

import { tareMemoryRows } from "./tareLibrary.ts";
import {
  searchTareMemoryRows,
  tareMemoryLinkChoices,
  tareMemoryRecallInput,
  tareMemoryStaleByName,
  tareMemoryViewFromKey,
  tareMemoryViewKey,
  tareRememberInput,
  tareStaleNeedsYouDecisions,
} from "./tareMemory.ts";

const entry = (name: string, patch: Partial<TareMemoryEntry> = {}): TareMemoryEntry => ({
  name,
  kind: "finding",
  path: `/findings/${name}.md`,
  summary: name,
  body: name,
  scope: "project",
  projects: ["shop"],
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

const proposal: TareProposal = {
  id: "abcd1234",
  kind: "preference",
  text: "Keep the cache cap in one place",
  at: 0,
  when: ["cache cap"],
  scope: "project",
  projects: ["shop"],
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
};

const hit = (name: string): TareMemoryRecalled => ({
  name,
  summary: name,
  scope: "project",
  confidence: "verified",
  supersededBy: null,
  score: 1,
  inScopeHere: true,
});

const rows = tareMemoryRows({
  entries: [
    entry("cache-holds-rows", { body: "The cache holds 4,000 rows." }),
    entry("billing-ttl", { body: "Rows are dropped after an hour.", projects: ["billing"] }),
    entry("old-redis", { status: "archived", body: "The cache lived in Redis." }),
    entry("uv-not-pip", { kind: "preference", scope: "universal", projects: [], due: true }),
  ],
  proposals: [proposal],
});
const names = (shown: ReadonlyArray<(typeof rows)[number]>) =>
  shown.map((row) => (row.kind === "entry" ? row.entry.name : `proposal:${row.proposal.id}`));
const none = tareMemoryStaleByName(null);

describe("searchTareMemoryRows", () => {
  it("puts what the server ranked first, then what holds the words", () => {
    const shown = searchTareMemoryRows({
      rows,
      view: { kind: "all" },
      query: "cache",
      stale: none,
      // The server found one the typed word is not in, and ranked it first.
      recalled: [hit("billing-ttl"), hit("cache-holds-rows")],
    });
    expect(names(shown)).toEqual([
      "billing-ttl",
      "cache-holds-rows",
      "proposal:abcd1234",
      "old-redis",
    ]);
  });

  it("keeps a search inside the view, and goes by the words until the server answers", () => {
    expect(
      names(
        searchTareMemoryRows({
          rows,
          view: { kind: "archived" },
          query: "cache",
          stale: none,
          recalled: [hit("cache-holds-rows")],
        }),
      ),
    ).toEqual(["old-redis"]);
    expect(
      names(
        searchTareMemoryRows({
          rows,
          view: { kind: "all" },
          query: "redis",
          stale: none,
          recalled: null,
        }),
      ),
    ).toEqual(["old-redis"]);
  });

  it("shows what has aged: out of date by its changed files, due by its review date", () => {
    const stale = tareMemoryStaleByName([
      { name: "cache-holds-rows", kind: "finding", project: "shop", changed: ["src/cache.py"] },
    ]);
    const show = (key: string) =>
      names(
        searchTareMemoryRows({
          rows,
          view: tareMemoryViewFromKey(key),
          query: "",
          stale,
          recalled: null,
        }),
      );
    expect(show("out-of-date")).toEqual(["cache-holds-rows"]);
    expect(show("due")).toEqual(["uv-not-pip"]);
    expect(show("project:billing")).toEqual(["billing-ttl"]);
  });

  it("shows what a coverage row opens: every name of a repository, and what was never read", () => {
    const covered = tareMemoryRows({
      entries: [
        entry("read", { injected: 3 }),
        entry("unread"),
        entry("unread-in-worktree", { projects: ["t3-1f2e"] }),
        entry("unread-archived", { status: "archived" }),
        entry("unread-tool", { scope: "tool", projects: [], tools: ["uv"] }),
      ],
      proposals: [proposal],
    });
    const show = (key: string) =>
      names(
        searchTareMemoryRows({
          rows: covered,
          view: tareMemoryViewFromKey(key),
          query: "",
          stale: none,
          recalled: null,
        }),
      );
    expect(show("project:shop,t3-1f2e")).toEqual([
      "proposal:abcd1234",
      "read",
      "unread",
      "unread-in-worktree",
      "unread-archived",
    ]);
    expect(show("never-read:project:shop,t3-1f2e")).toEqual(["unread", "unread-in-worktree"]);
    expect(show("never-read:tools")).toEqual(["unread-tool"]);
    expect(show("tools")).toEqual(["unread-tool"]);
  });
});

describe("tareMemoryLinkChoices", () => {
  it("offers findings in force that are not linked yet, narrowed by what is typed", () => {
    const from = entry("retry-budget", { links: ["linked-already"] });
    const entries = [
      from,
      entry("linked-already"),
      entry("queue-backlog", { summary: "The queue backs up under load." }),
      entry("stale-cache"),
      entry("retired", { status: "archived" }),
      entry("replaced", { supersededBy: "stale-cache" }),
      entry("a choice", { kind: "preference" }),
    ];
    const names = (query: string, of = from) =>
      tareMemoryLinkChoices(entries, of, query).map((choice) => choice.name);
    expect(names("")).toEqual(["queue-backlog", "stale-cache"]);
    expect(names("LOAD queue")).toEqual(["queue-backlog"]);
    expect(names("nothing like it")).toEqual([]);
    // A preference links to nothing.
    expect(names("", entries.at(-1))).toEqual([]);
  });
});

describe("tareMemoryView", () => {
  it("round-trips its keys and searches from the project it is filtered to", () => {
    for (const key of ["out-of-date", "due", "archived", "needs-a-look", "project:shop"]) {
      expect(tareMemoryViewKey(tareMemoryViewFromKey(key))).toBe(key);
    }
    expect(tareMemoryRecallInput(" cache ", tareMemoryViewFromKey("project:shop"))).toEqual({
      query: "cache",
      project: "shop",
    });
    expect(tareMemoryRecallInput("ca", { kind: "all" })).toBeNull();
  });
});

describe("tareRememberInput", () => {
  it("splits the terms and scopes to the project named", () => {
    expect(
      tareRememberInput({ text: " Use uv. ", terms: "python, pip ,python\nvenv", project: "" }),
    ).toEqual({
      ok: true,
      input: {
        text: "Use uv.",
        when: ["python", "pip", "venv"],
        scope: "universal",
        projects: [],
        tools: [],
      },
    });
    expect(
      tareRememberInput({ text: "Use uv.", terms: "python", project: " shop " }),
    ).toMatchObject({ input: { scope: "project", projects: ["shop"] } });
    expect(tareRememberInput({ text: "Use uv.", terms: " , ", project: "" })).toEqual({
      ok: false,
      missing: "terms",
    });
  });
});

describe("tareStaleNeedsYouDecisions", () => {
  it("is one row naming the projects, and none when nothing has changed", () => {
    const decisions = tareStaleNeedsYouDecisions({
      stale: [
        { name: "a", kind: "finding", project: "shop", changed: ["x"] },
        { name: "b", kind: "preference", project: "shop", changed: ["y"] },
      ],
      text: (count) => `${count} out of date`,
      openLabel: "Review",
      open: async () => undefined,
    });
    expect(decisions).toMatchObject([
      { key: "tare-memory:stale", where: "shop", text: "2 out of date" },
    ]);
    expect(
      tareStaleNeedsYouDecisions({
        stale: [],
        text: String,
        openLabel: "Review",
        open: async () => undefined,
      }),
    ).toEqual([]);
  });
});
