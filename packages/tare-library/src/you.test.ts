import { describe, expect, it } from "vite-plus/test";

import {
  isThrowawayFolder,
  personaHeader,
  youProfile,
  youProfileOfPreferences,
  type YouProfileEntry,
} from "./you.ts";
import * as Format from "./format.ts";

const trait = (
  name: string,
  kind: YouProfileEntry["trait"],
  savedOn: string,
  more: Partial<YouProfileEntry> = {},
): YouProfileEntry => ({
  name,
  trait: kind,
  status: "active",
  supersededBy: null,
  body: `${name} first line.\n\n**Why:** not part of the profile`,
  savedOn,
  ...more,
});

describe("youProfile", () => {
  it("is empty when no trait is kept", () => {
    expect(youProfile([])).toEqual({ text: "", shown: 0, omitted: 0 });
    expect(youProfile([trait("plain", undefined, "2026-12-01")]).text).toBe("");
  });

  it("groups by kind, newest first, and leaves out what is not live", () => {
    const profile = youProfile([
      trait("pref-old", "preference", "2026-11"),
      trait("pref-new", "preference", "2026-12-02"),
      trait("decides", "decision", "2026-12-01"),
      trait("corrects", "correction", "2026-10-01"),
      trait("archived", "correction", "2026-12-20", { status: "archived" }),
      trait("contested", "correction", "2026-12-20", { status: "contested" }),
      trait("replaced", "decision", "2026-12-20", { supersededBy: "decides" }),
      trait("not-a-trait", null, "2026-12-20"),
    ]);
    expect(profile.text).toBe(
      [
        "What they keep correcting:\n- corrects first line.",
        "How they decide, and what is theirs to decide:\n- decides first line.",
        "How they want work done:\n- pref-new first line.\n- pref-old first line.",
      ].join("\n\n"),
    );
    expect(profile).toMatchObject({ shown: 4, omitted: 0 });
  });

  it("stays inside the budget by dropping the oldest lines of the largest group", () => {
    const entries = [
      trait("keep-correction", "correction", "2026-01-01"),
      ...Array.from({ length: 40 }, (_, index) =>
        trait(`pref-${String(index).padStart(2, "0")}`, "preference", `2026-03-${10 + index}`, {
          body: `Preference number ${index} ${"x".repeat(80)}`,
        }),
      ),
    ];
    const profile = youProfile(entries);
    expect(profile.text.length).toBeLessThanOrEqual(2000);
    expect(profile.shown + profile.omitted).toBe(41);
    expect(profile.omitted).toBeGreaterThan(0);
    expect(profile.text).toContain("- keep-correction first line.");
    // The newest preference survives; the oldest is the first to go.
    expect(profile.text).toContain("Preference number 39 ");
    expect(profile.text).not.toContain("Preference number 0 ");
    expect(
      profile.text.endsWith(`(${profile.omitted} more are left out to keep this short.)`),
    ).toBe(true);
    expect(youProfile(entries, 10)).toEqual({ text: "", shown: 0, omitted: 41 });
  });

  it("reads a kept trait's file", () => {
    const kept = Format.parsePreference(
      "never-push",
      "---\nname: never-push\ntype: preference\nscope: universal\napplies_when: []\nlearned: 2026-12\ntrait: decision\naccepted: 2026-12-26\n---\n\nNever push without asking.\n",
    );
    expect(youProfileOfPreferences(kept ? [kept] : []).text).toBe(
      "How they decide, and what is theirs to decide:\n- Never push without asking.",
    );
  });
});

describe("isThrowawayFolder", () => {
  it("tells temp, pytest and scratch folders from real ones, as a path or a persona's file name", () => {
    for (const folder of [
      "/private/tmp/claude-501/s/728913859584/scratchpad/throwaway-projects/hello-sst",
      "/tmp/thing",
      "/Users/me/code/scratch/idea",
      "private-tmp-claude-501-s-728913859584-scratchpad-throwaway-projects-hello-sst",
      "private-var-folders-4k-27qx-T-pytest-of-me-pytest-702-test_writes0-code-dough",
    ]) {
      expect(isThrowawayFolder(folder), folder).toBe(true);
    }
    for (const folder of [
      "/Users/me/Documents/Code/tare-t3",
      "Users-me-Documents-Code-tare-t3",
      "Users-me-Documents-Code-my-temp-converter",
    ]) {
      expect(isThrowawayFolder(folder), folder).toBe(false);
    }
  });
});

describe("personaHeader", () => {
  it("reads the name, day and reply count the builder writes", () => {
    expect(
      personaHeader(
        "# How tare-t3 is worked on -- autonomy profile\n\nBuilt 2026-12-24 from 30 of your replies in 2 session(s) here.\n**Edit this freely.**",
      ),
    ).toEqual({ name: "tare-t3", builtOn: "2026-12-24", replies: 30 });
    expect(personaHeader("# How app is worked on -- autonomy profile\n\nMy own notes.")).toEqual({
      name: "app",
      builtOn: null,
      replies: null,
    });
    expect(personaHeader("Just my notes.")).toBeNull();
  });
});
