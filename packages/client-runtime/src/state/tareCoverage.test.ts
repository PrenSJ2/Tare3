import type { TareCoverageRow } from "@t3tools/contracts/tareLibrary";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  filterTareCoverageRows,
  sortTareCoverageRows,
  splitTareCoverageRows,
  tareCoverageCount,
  tareCoverageEmptyLine,
  tareCoverageNeverReadShare,
  tareCoverageNeverReadView,
  tareCoverageRowHint,
  tareCoverageRowLabel,
  tareCoverageRowLine,
  tareCoverageRowView,
  tareCoverageViewLabel,
} from "./tareCoverage.ts";
import { tareMemoryViewFromKey, tareMemoryViewKey } from "./tareMemory.ts";

const resolve = mSource;

const row = (patch: Partial<TareCoverageRow>): TareCoverageRow => ({
  kind: "project",
  name: "shop",
  names: ["shop"],
  held: 0,
  added7d: 0,
  read30d: 0,
  neverRead: 0,
  proposals: 0,
  ...patch,
});

describe("the coverage table", () => {
  it("puts the most held first, and Everywhere ahead of a project that holds as much", () => {
    const rows = sortTareCoverageRows([
      row({ name: "blog", held: 2 }),
      row({ name: "shop", held: 9 }),
      row({ kind: "tools", name: "", held: 2 }),
      row({ kind: "everywhere", name: "", held: 2 }),
      row({ name: "api", held: 2 }),
    ]);
    expect(rows.map((each) => each.name || each.kind)).toEqual([
      "shop",
      "everywhere",
      "tools",
      "api",
      "blog",
    ]);
  });

  it("writes a count it was not given as a dash, never 0, and leaves a count of none out", () => {
    expect(tareCoverageCount(0)).toBe("0");
    expect(tareCoverageCount(null)).toBe("–");
    const unread = row({ held: 4, read30d: null });
    expect(tareCoverageRowLine(unread, ["held", "read30d", "proposals"], resolve)).toBe(
      "Held 4 · Read in 30 days –",
    );
    expect(tareCoverageRowLine(unread, ["held", "read30d"], resolve, true)).toBe(
      "Held 4 · Read in 30 days Not reported",
    );
  });

  it("counts together the projects that were only read in", () => {
    const rows = [
      row({ name: "shop", held: 2, neverRead: 1 }),
      row({ name: "api", read30d: 3 }),
      row({ name: "blog", proposals: 1 }),
      row({ kind: "everywhere", name: "" }),
    ];
    const { held, empty } = splitTareCoverageRows(rows);
    expect(held.map((each) => each.name || each.kind)).toEqual(["shop", "blog", "everywhere"]);
    expect(empty.map((each) => each.name)).toEqual(["api"]);
    expect(tareCoverageEmptyLine(empty, resolve)).toEqual({
      label: "1 project holds no memory yet",
      names: "api",
    });
    expect(tareCoverageNeverReadShare(rows[0]!)).toBe(0.5);
    expect(tareCoverageNeverReadShare(rows[1]!)).toBeNull();
  });

  it("names a folder that is no project readably, and says so", () => {
    const name = "nightshift__dispatch__ed8f73186fce";
    const folder = row({ name, names: [name], held: 3 });
    expect(tareCoverageRowLabel(folder, resolve)).toBe("nightshift / dispatch");
    expect(tareCoverageRowHint(folder, resolve)).toBe("unlinked folder");
    expect(tareCoverageRowHint(row({}), resolve)).toBeNull();
    expect(tareCoverageRowLine(folder, ["held", "proposals"], resolve)).toBe(
      "unlinked folder · Held 3",
    );
    // Still found by the name it is filed under.
    expect(filterTareCoverageRows([folder], "ed8f", resolve)).toEqual([folder]);
  });

  it("finds a row by a worktree's name folded into it", () => {
    const rows = [row({ names: ["shop", "t3-1f2e"] }), row({ name: "blog", names: ["blog"] })];
    expect(filterTareCoverageRows(rows, "1F2E", resolve)).toEqual([rows[0]]);
    expect(filterTareCoverageRows(rows, "  ", resolve)).toEqual(rows);
  });

  it("opens the list on every name the row stands for, and survives the URL", () => {
    const merged = row({ names: ["shop", "t3-1f2e"], held: 3, neverRead: 2 });
    const view = tareCoverageRowView(merged);
    expect(view).toEqual({ kind: "project", project: "shop,t3-1f2e" });
    const never = tareCoverageNeverReadView(merged);
    expect(tareMemoryViewFromKey(tareMemoryViewKey(never!))).toEqual(never);
    expect(tareCoverageViewLabel(never!, resolve)).toBe("Never read · shop");
    expect(tareCoverageViewLabel(view!, resolve)).toBe("shop");
    expect(tareCoverageViewLabel({ kind: "due" }, resolve)).toBeNull();
    const tools = tareCoverageNeverReadView(row({ kind: "tools", names: [], neverRead: 1 }));
    expect(tareMemoryViewKey(tools!)).toBe("never-read:tools");
    expect(tareMemoryViewFromKey("never-read:tools")).toEqual(tools);
  });

  it("opens nothing where there is nothing to list", () => {
    // Read in but holding nothing; and a never-read count the log could not give.
    expect(tareCoverageRowView(row({ read30d: 0 }))).toBeNull();
    expect(tareCoverageNeverReadView(row({ held: 3, neverRead: null }))).toBeNull();
    expect(tareCoverageNeverReadView(row({ held: 3, neverRead: 0 }))).toBeNull();
    expect(tareCoverageRowView(row({ proposals: 1 }))).not.toBeNull();
  });
});
