import { describe, expect, it } from "@effect/vitest";

import { golden } from "../test/golden.ts";
import * as Rules from "./rules.ts";

const ordinary = Rules.ordinaryIn(`${golden.ordinary.words.join("\n")}\n`);
const world: Rules.RouterWorld = {
  projectsRoot: "/work/code",
  rootEntries: golden.root_entries,
  holdsProjects: true,
  home: "/Users/dev",
  ordinary,
};
const names = (projects: ReadonlyArray<Rules.KnownProject>) => projects.map((p) => p.name);

describe("the router's rules answer as the Python's do", () => {
  it("holds the Python's word sets and caps", () => {
    expect([...Rules.GENERIC].toSorted()).toEqual(golden.constants.GENERIC);
    expect([...Rules.SLUG_STOP].toSorted()).toEqual(golden.constants.SLUG_STOP);
    expect(Rules.MAX_CANDIDATES).toBe(golden.constants.MAX_CANDIDATES);
  });

  it("asks the word list whether a word is ordinary, and says yes without one", () => {
    for (const { word, ordinary: expected } of golden.ordinary.cases) {
      expect(ordinary(word), word).toBe(expected);
    }
    expect(Rules.ordinaryIn(null)("vive")).toBe(golden.ordinary.without_a_list);
  });

  it("finds the projects a prompt names, whole words only", () => {
    for (const { prompt, named } of golden.named) {
      expect(names(Rules.named(prompt, golden.known)), prompt).toEqual(named);
    }
  });

  it("lets a compound name or one with a digit decide, and an ordinary word not", () => {
    for (const { name, distinctive } of golden.distinctive) {
      expect(Rules.distinctive(name, world), name).toBe(distinctive);
    }
  });

  it("reads a request to start a new project, and the name it gives", () => {
    for (const { prompt, starts } of golden.starts_new) {
      expect(Rules.startsNew(prompt), prompt).toBe(starts);
    }
    for (const { prompt, name } of golden.new_name) {
      expect(Rules.newName(prompt), prompt).toBe(name);
    }
    for (const { text, limit, slug } of golden.slugify) {
      expect(Rules.slugify(text, limit), text).toBe(slug);
    }
  });

  it("never proposes a path that is on disk or the name of a project that exists", () => {
    for (const { name, proposed } of golden.proposed) {
      expect(Rules.proposed(name, golden.known, world), name).toEqual({
        name: proposed[0],
        path: proposed[1],
      });
    }
  });

  it("resolves a named target to the projects it means, or says why not", () => {
    for (const { target, hits, how } of golden.resolve_target) {
      const found = Rules.resolveTarget(target, golden.known, world);
      expect([names(found.hits), found.how], target).toEqual([hits, how]);
    }
    for (const { target, near } of golden.near) {
      expect(names(Rules.near(target, golden.known)), target).toEqual(near);
    }
  });

  // Where the Python would start a session in any repository, Tare3 has only its own projects.
  it("turns away a path that is in no project here", () => {
    expect(Rules.resolveTarget("/tmp", golden.known, world)).toEqual({
      hits: [],
      how: "/tmp is not in a project here",
    });
    expect(Rules.resolveTarget("~/notes/../scratch/", golden.known, world).how).toBe(
      "/Users/dev/scratch is not in a project here",
    );
    expect(names(Rules.resolveTarget("/work/code/vive/", golden.known, world).hits)).toEqual([
      "vive",
    ]);
  });

  it("names projects by folder, most recently active first", () => {
    const byPath = new Map<string, { path: string; liveSessions: number; lastActive: number }>();
    for (const { path, at } of golden.names.rows) {
      const held = byPath.get(path) ?? { path, liveSessions: 0, lastActive: 0 };
      byPath.set(path, {
        path,
        liveSessions: held.liveSessions + 1,
        lastActive: Math.max(held.lastActive, at),
      });
    }
    expect(Rules.knownProjects([...byPath.values()])).toEqual(golden.names.projects);
    expect(
      Rules.knownProjects([{ path: "/work/code/quiet", liveSessions: 0, lastActive: 0 }]),
    ).toEqual([{ name: "quiet", path: "/work/code/quiet", live_sessions: 0, last_active: null }]);
  });
});
