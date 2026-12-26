import type { TareLesson, TareSkillDraftSummary } from "@t3tools/contracts/tare/learning";
import type { TareMemoryEntry, TareProposal } from "@t3tools/contracts/tareLibrary";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  tareRecentFeed,
  tareRecentMoreLine,
  tareRecentRowLine,
  tareRecentUndatedFrom,
  tareRecentWaitingLabel,
  tareRecentWhenLabel,
} from "./tareRecent.ts";

const entry = (name: string, patch: Partial<TareMemoryEntry> = {}): TareMemoryEntry => ({
  name,
  kind: "finding",
  path: `/home/.claude/brain/findings/${name}.md`,
  summary: `${name} summary`,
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

const proposal = (id: string, patch: Partial<TareProposal> = {}): TareProposal => ({
  id,
  kind: "finding",
  text: `proposal ${id}`,
  at: 0,
  when: [],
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
  ...patch,
});

const lesson = (number: number, status: string): TareLesson => ({
  number,
  rule: `rule ${number}`,
  why: "",
  project: "shop",
  session: "abcd1234",
  status,
});

const NOW = Date.UTC(2026, 11, 26, 12);
const seconds = (ms: number) => Math.floor(ms / 1000);

describe("tareRecentFeed", () => {
  const drafts: TareSkillDraftSummary[] = [
    { name: "release-app", description: "cut a release", draftedAt: "2026-12-24T09:00:00.000Z" },
    { name: "undated", description: "" },
  ];
  const feed = tareRecentFeed({
    memory: {
      proposals: [
        proposal("a1", { at: seconds(NOW) - 3 * 3600, by: "learner" }),
        proposal("b2", { at: seconds(NOW) - 60, by: "orchestrator", trait: "correction" }),
        proposal("c3", { kind: "link", at: seconds(NOW) }),
        proposal("d4", { kind: "supersede", at: seconds(NOW) }),
        proposal("e5", { by: "plugin" }),
      ],
      entries: [
        entry("kept", { savedOn: "2026-12-25", source: "session abcd1234" }),
        entry("pref", {
          kind: "preference",
          savedOn: "2026-12",
          scope: "universal",
          projects: [],
          source: "saved from Tare3",
        }),
        entry("old", { savedOn: "2026-01-02", status: "archived", projects: ["api"] }),
        entry("mine", { kind: "preference", trait: "decision", savedOn: "2026-12-20" }),
        entry("hand-made", { status: "contested", source: "notes" }),
      ],
    },
    lessons: [lesson(1, "accepted"), lesson(2, "proposed"), lesson(3, "parked")],
    drafts,
  });

  it("puts the newest first and what has no time last, never guessing one", () => {
    expect(feed.rows.map((row) => row.key)).toEqual([
      "proposal:b2",
      "proposal:a1",
      "entry:kept",
      "draft:release-app",
      "entry:mine",
      "entry:pref",
      "entry:old",
      "proposal:e5",
      "entry:hand-made",
      "draft:undated",
      "lesson:3",
      "lesson:2",
      "lesson:1",
    ]);
    expect(feed.rows.filter((row) => row.when === null).map((row) => row.key)).toEqual([
      "proposal:e5",
      "entry:hand-made",
      "draft:undated",
      "lesson:3",
      "lesson:2",
      "lesson:1",
    ]);
    expect(feed.more).toBe(0);
    expect(tareRecentUndatedFrom(feed.rows)).toBe(7);
    expect(tareRecentUndatedFrom(feed.rows.slice(7))).toBe(-1);
    expect(tareRecentUndatedFrom(feed.rows.slice(0, 7))).toBe(-1);
  });

  it("says what each row is, its state and where it came from only as far as the data does", () => {
    const facts = Object.fromEntries(
      feed.rows.map((row) => [row.key, [row.kind, row.state, row.origin, row.target.page]]),
    );
    expect(facts).toEqual({
      "proposal:b2": ["trait", "waiting", "orchestrator", "you"],
      "proposal:a1": ["finding", "waiting", "learner", "memory"],
      "entry:kept": ["finding", "kept", "conversation", "memory"],
      "draft:release-app": ["draft", "waiting", "learner", "learning"],
      "entry:mine": ["trait", "kept", null, "you"],
      "entry:pref": ["preference", "kept", "you", "memory"],
      "entry:old": ["finding", "archived", null, "memory"],
      "proposal:e5": ["finding", "waiting", null, "memory"],
      "entry:hand-made": ["finding", "disputed", null, "memory"],
      "draft:undated": ["draft", "waiting", "learner", "learning"],
      "lesson:3": ["lesson", null, "learner", "learning"],
      "lesson:2": ["lesson", "waiting", "learner", "learning"],
      "lesson:1": ["lesson", "kept", "learner", "learning"],
    });
  });

  it("narrows to one project and counts what the cut leaves out", () => {
    expect(feed.projects).toEqual(["shop", "api"]);
    const input = {
      memory: {
        proposals: [],
        entries: [
          entry("a", { savedOn: "2026-12-01" }),
          entry("b", { savedOn: "2026-12-03" }),
          entry("c", { savedOn: "2026-12-02", projects: ["api"] }),
          entry("d", { savedOn: "2026-12-04", scope: "universal" }),
        ],
      },
      lessons: [lesson(1, "proposed")],
      drafts: [],
    };
    const shop = tareRecentFeed({ ...input, project: "shop", limit: 1 });
    expect(shop.rows.map((row) => row.key)).toEqual(["entry:b"]);
    expect(shop.more).toBe(1);
    expect(shop.projects).toEqual(["shop", "api"]);
    expect(tareRecentMoreLine(shop, mSource)).toBe("Showing the newest 1 of 2.");
    expect(tareRecentMoreLine(tareRecentFeed(input), mSource)).toBe("");
    // A project that stopped being a choice is no filter: the control to clear it is gone too.
    const gone = tareRecentFeed({ ...input, project: "site" });
    expect(gone.project).toBeNull();
    expect(gone.rows).toHaveLength(5);
    expect(shop.project).toBe("shop");
  });
});

describe("tareRecentWhenLabel", () => {
  const label = (when: Parameters<typeof tareRecentWhenLabel>[0]) =>
    tareRecentWhenLabel(when, mSource, NOW, "en-US");

  it("is no finer than the time the item carries", () => {
    expect(label({ precision: "instant", atMs: NOW - 3 * 3_600_000 })).toBe("3h ago");
    expect(label({ precision: "day", atMs: Date.UTC(2026, 11, 26) })).toBe("today");
    expect(label({ precision: "day", atMs: Date.UTC(2026, 11, 22) })).toBe("4d ago");
    expect(label({ precision: "month", atMs: Date.UTC(2026, 11, 1) })).toBe("this month");
    expect(label({ precision: "month", atMs: Date.UTC(2026, 10, 1) })).toBe("Nov 2026");
  });

  it("leaves the time out of a row that has none", () => {
    const [row] = tareRecentFeed({
      memory: { proposals: [], entries: [] },
      lessons: [lesson(4, "proposed")],
      drafts: [],
    }).rows;
    expect(row && tareRecentRowLine(row, mSource, NOW, "en-US")).toBe("Everywhere");
    expect(row && tareRecentWaitingLabel(row, mSource)).toBe("waiting for you");
  });
});
