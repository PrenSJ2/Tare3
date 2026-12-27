import type { TareMemoryEntry, TareProposal } from "@t3tools/contracts/tareLibrary";
import { describe, expect, it } from "vite-plus/test";

import { tareMemoryRows } from "./tareLibrary.ts";
import {
  TARE_MEMORY_MAP_HOME,
  tareMemoryMap,
  tareMemoryMapAround,
  tareMemoryMapDetail,
  tareMemoryMapHit,
  tareMemoryMapZoomed,
} from "./tareMemoryMap.ts";

const entry = (name: string, patch: Partial<TareMemoryEntry> = {}): TareMemoryEntry => ({
  name,
  kind: "finding",
  path: `/store/${name}.md`,
  summary: `${name} holds.`,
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
  projects: ["tare"],
  tools: [],
  why: "",
  how: "",
  target: "",
  source: "",
  excerpt: "",
  by: "",
  duplicateOf: "",
  unsupported: [],
  also: [],
  ...patch,
});

const rows = tareMemoryRows({
  entries: [
    entry("a", { links: ["b"], injected: 9 }),
    entry("b", { backlinks: ["a"], tools: ["git"] }),
    entry("old", { supersededBy: "a" }),
    entry("gone", { status: "archived" }),
    entry("late", { due: true }),
    entry("also", { projects: ["tare", "visi"] }),
    entry("all", { scope: "universal", projects: [] }),
    entry("uv", { scope: "tool", projects: [], tools: ["uv"] }),
    entry("far", { projects: ["visi"], links: ["a", "nobody"] }),
  ],
  proposals: [
    proposal("p1"),
    proposal("l1", { kind: "link", target: "a", text: "uv" }),
    proposal("l2", { kind: "link", target: "a", text: "b" }),
  ],
});

describe("tareMemoryMap", () => {
  const map = tareMemoryMap(rows, new Set(["also"]));
  const node = (key: string) => map.nodes.find((candidate) => candidate.key === key);

  it("draws a hub for each place that holds something, and none for one that holds nothing", () => {
    expect(map.hubs.map((hub) => [hub.key, hub.count])).toEqual([
      ["project:tare", 7],
      ["everywhere", 1],
      ["project:visi", 1],
      ["tool:uv", 1],
    ]);
    expect(node("entry:b")?.hub).toBe("project:tare");
    // `b` also applies to git and `also` to visi: only visi holds anything to be joined to.
    expect(map.edges.filter((edge) => edge.kind === "also-in")).toEqual([
      {
        key: "also:entry:also>project:visi",
        kind: "also-in",
        from: "entry:also",
        to: "project:visi",
      },
    ]);
  });

  it("names a hub readably, in the room it has", () => {
    const named = tareMemoryMap(
      tareMemoryRows({
        entries: [
          entry("x", { projects: ["nightshift__dispatch__ed8f73186fce"] }),
          entry("y", { projects: ["a-project-with-a-very-long-name-indeed"] }),
        ],
        proposals: [],
      }),
    );
    expect(named.hubs.map((hub) => hub.label)).toEqual([
      "a-project-with-a-very…",
      "nightshift / dispatch",
    ]);
  });

  it("joins what links to what once, and leaves out a link to nothing drawn", () => {
    const between = map.edges.filter((edge) => edge.kind !== "also-in");
    expect(between.map((edge) => [edge.kind, edge.from, edge.to]).sort()).toEqual([
      ["link", "entry:a", "entry:b"],
      ["link", "entry:far", "entry:a"],
      ["replaced", "entry:old", "entry:a"],
      ["suggested", "entry:a", "entry:uv"],
    ]);
    expect(between.find((edge) => edge.kind === "suggested")?.row).toBe("proposal:l1");
    expect(node("proposal:l1")).toBeUndefined();
  });

  it("colours by state and sizes by use", () => {
    expect(node("proposal:p1")?.mark).toBe("needs-a-look");
    expect(node("entry:late")?.mark).toBe("due");
    expect(node("entry:also")?.mark).toBe("due");
    expect(node("entry:gone")?.mark).toBe("archived");
    expect(node("entry:old")?.mark).toBe("archived");
    expect(node("entry:a")?.mark).toBe("active");
    expect(node("entry:a")?.r).toBeGreaterThan(node("entry:b")?.r ?? 0);
  });

  it("draws the same memory the same way, inside its bounds and without overlap", () => {
    expect(tareMemoryMap(rows, new Set(["also"]))).toEqual(map);
    for (const placed of map.nodes) {
      expect(placed.x).toBeGreaterThan(0);
      expect(placed.x).toBeLessThan(map.width);
      expect(placed.y).toBeGreaterThan(0);
      expect(placed.y).toBeLessThan(map.height);
    }
    const many = tareMemoryMap(
      tareMemoryRows({
        entries: Array.from({ length: 300 }, (_, index) =>
          entry(`e${index}`, { projects: [`p${index % 7}`], injected: index % 30 }),
        ),
        proposals: [],
      }),
    );
    expect(many.nodes).toHaveLength(300);
    for (const [index, left] of many.nodes.entries()) {
      for (const right of many.nodes.slice(index + 1)) {
        const apart = Math.hypot(left.x - right.x, left.y - right.y);
        expect(apart).toBeGreaterThan(left.r + right.r);
      }
    }
    for (const [index, left] of many.hubs.entries()) {
      for (const right of many.hubs.slice(index + 1)) {
        expect(Math.hypot(left.x - right.x, left.y - right.y)).toBeGreaterThan(left.r + right.r);
      }
    }
  });

  it("fills the pane it is given, with dots big enough to click", () => {
    const pane = { width: 760, height: 640 };
    const real = tareMemoryMap(
      tareMemoryRows({
        entries: [22, 20, 17, 8, 5, 4, 3, 3, 1, 1, 1, 1].flatMap((count, project) =>
          Array.from({ length: count }, (_, index) =>
            entry(`p${project}-${index}`, { projects: [`project-${project}`] }),
          ),
        ),
        proposals: [],
      }),
      new Set(),
      new Map(),
      pane,
    );
    // It fits, so a unit is a screen pixel and nothing is shrunk to be shown.
    expect([real.width, real.height]).toEqual([pane.width, pane.height]);
    const xs = real.hubs.flatMap((hub) => [hub.x - hub.r, hub.x + hub.r]);
    const ys = real.hubs.flatMap((hub) => [hub.y - hub.r, hub.y + hub.r]);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThanOrEqual(pane.width);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(pane.height * 0.75);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(pane.width * 0.75);
    for (const placed of real.nodes) expect(placed.r).toBeGreaterThanOrEqual(4);

    // Far more than the pane holds: the same shape, larger, for the picture to shrink.
    const crowded = tareMemoryMap(
      tareMemoryRows({
        entries: Array.from({ length: 900 }, (_, index) =>
          entry(`e${index}`, { projects: [`p${index % 40}`] }),
        ),
        proposals: [],
      }),
      new Set(),
      new Map(),
      pane,
    );
    expect(crowded.width).toBeGreaterThan(pane.width);
    expect(crowded.width / crowded.height).toBeCloseTo(pane.width / pane.height, 2);
  });

  it("shows more of each entry as the zoom grows, and does not flick at a threshold", () => {
    expect([1, 2.2, 4, 8].map((zoom) => tareMemoryMapDetail(zoom))).toEqual([0, 1, 2, 3]);
    // Just under where the card appeared: kept while it is shown, not yet drawn while it is not.
    expect(tareMemoryMapDetail(7.5, 3)).toBe(3);
    expect(tareMemoryMapDetail(7.5, 2)).toBe(2);
    expect(tareMemoryMapDetail(7, 3)).toBe(2);
  });

  it("zooms about a point inside its limits, and a touch chooses the nearest dot or suggestion", () => {
    const zoomed = tareMemoryMapZoomed(TARE_MEMORY_MAP_HOME, 4, { x: 100, y: 50 });
    expect(zoomed).toEqual({ k: 4, detail: 2, x: -300, y: -150 });
    // The point zoomed about is drawn where it was.
    expect(100 * zoomed.k + zoomed.x).toBe(100);
    expect(tareMemoryMapZoomed(zoomed, 100, { x: 0, y: 0 }).k).toBe(12);
    expect(tareMemoryMapZoomed(zoomed, 0.001, { x: 0, y: 0 }).k).toBe(0.5);

    const a = map.nodes.find((node) => node.key === "entry:a")!;
    expect(tareMemoryMapHit(map, { x: a.x + 3, y: a.y }, 10)).toBe("entry:a");
    expect(tareMemoryMapHit(map, { x: -500, y: -500 }, 10)).toBeNull();
    // Half way along a suggested link, away from any dot, is the proposal that suggests it.
    const dotFree = tareMemoryMap(
      rows.filter((row) => /^(entry:(a|uv)|proposal:l1)$/.test(row.key)),
    );
    const [from, to] = [dotFree.nodes[0]!, dotFree.nodes[1]!];
    expect(tareMemoryMapHit(dotFree, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, 6)).toBe(
      "proposal:l1",
    );
  });

  it("draws one entry with what it links to around it, two steps out and no further", () => {
    const chain = tareMemoryMap(
      tareMemoryRows({
        entries: [
          entry("a", { links: ["b"] }),
          entry("b", { links: ["c"] }),
          entry("c", { links: ["d"] }),
          entry("d"),
          entry("alone"),
        ],
        proposals: [],
      }),
    );
    const around = tareMemoryMapAround(chain, "entry:a");
    expect(around?.nodes.map((node) => node.key)).toEqual(["entry:a", "entry:b", "entry:c"]);
    expect(around?.edges.map((edge) => edge.key)).toEqual(["entry:a~entry:b", "entry:b~entry:c"]);
    expect(around?.hubs).toEqual([]);
    // Nothing to draw around an entry that links to nothing, or one that is not on the map.
    expect(tareMemoryMapAround(chain, "entry:alone")).toBeNull();
    expect(tareMemoryMapAround(chain, "entry:missing")).toBeNull();
  });
});
