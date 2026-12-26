import type { TareMemoryActivity } from "@t3tools/contracts/tareLibrary";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  tareMemoryMarks,
  tareMemoryUseDetail,
  tareMemoryUseLabel,
  tareMemoryUses,
} from "./tareMemoryActivity.ts";

const MINUTE = 60_000;
const AT = 1_800_000_000_000;
const activity = (
  entries: ReadonlyArray<[name: string, readAgo: number | null, writtenAgo: number | null]>,
  at = AT,
): TareMemoryActivity => ({
  at,
  windowMs: 24 * 60 * MINUTE,
  entries: entries.map(([name, readAgo, writtenAgo]) => ({
    name,
    readAt: readAgo === null ? null : AT - readAgo,
    writtenAt: writtenAgo === null ? null : AT - writtenAgo,
  })),
});

describe("tareMemoryUses", () => {
  it("tells just now from earlier, and leaves out what is older than the window", () => {
    const uses = tareMemoryUses(
      activity([
        ["live", 30_000, null],
        ["earlier", 3 * MINUTE, 150 * MINUTE],
        ["stale", 25 * 60 * MINUTE, null],
      ]),
    );
    expect([...uses]).toEqual([
      ["live", { read: { recency: "now", minutes: 0 }, written: null }],
      [
        "earlier",
        { read: { recency: "recent", minutes: 3 }, written: { recency: "recent", minutes: 120 } },
      ],
    ]);
    expect(tareMemoryUseLabel(uses.get("live"), mSource)).toBe("used just now");
    expect(tareMemoryUseLabel(uses.get("earlier"), mSource)).toBe("used 3 min ago");
    expect(tareMemoryUseLabel(uses.get("stale"), mSource)).toBeNull();
    expect(tareMemoryUseDetail(uses.get("earlier"), mSource)).toEqual([
      { label: "Last used", value: "3 min ago" },
      { label: "Last saved", value: "2 h ago" },
    ]);
    expect(
      tareMemoryUseLabel(
        tareMemoryUses(activity([["kept", 90 * MINUTE, 5 * MINUTE]])).get("kept"),
        mSource,
      ),
    ).toBe("saved 5 min ago");
  });

  it("keeps the last answer until a label or a ring would change", () => {
    const first = tareMemoryUses(activity([["a", 10 * MINUTE, null]]));
    const marks = tareMemoryMarks(first);
    // Twelve seconds on: the same minute, so the same objects and nothing redraws.
    const same = tareMemoryUses(activity([["a", 10 * MINUTE, null]], AT + 12_000), first);
    expect(same).toBe(first);
    // A minute on the label changes, the ring does not.
    const later = tareMemoryUses(activity([["a", 10 * MINUTE, null]], AT + MINUTE), first);
    expect(later).not.toBe(first);
    expect(tareMemoryMarks(later, marks)).toBe(marks);
    const again = tareMemoryUses(activity([["a", 0, null]]), later);
    expect([...tareMemoryMarks(again, marks)]).toEqual([["a", { read: "now", written: null }]]);
    expect(tareMemoryUses(null, again).size).toBe(0);
  });
});
