import { describe, expect, it } from "@effect/vitest";

import { check } from "./draftgate.ts";

const GOOD = {
  description: "Release the iOS app to TestFlight after a version bump",
  steps: [
    "Bump the build number in project.yml",
    "Archive with the release scheme",
    "Upload the archive with altool",
    "Add release notes in App Store Connect",
  ],
};
const installed = new Map([["ship-ios", GOOD.description]]);

describe("the gate a skill draft passes", () => {
  it("lets a specific, followable draft through", () => {
    expect(check("release-ios", GOOD, new Map())).toEqual([]);
  });

  it.each([
    [
      "release-ios",
      { description: "Deploy" },
      "its description is too short to say when to use it",
    ],
    [
      "release-ios",
      { description: "Various tasks around releasing the iOS app" },
      "its description is too vague to trigger on the right prompts",
    ],
    ["release-ios", { steps: ["a", "b"] }, "it has fewer than 3 steps"],
    [
      "release-ios",
      { steps: ["Run", "Then this", "Do", "Upload the archive with altool"] },
      "most of its steps are too terse to follow",
    ],
    [
      "release-ios",
      { steps: [...GOOD.steps, "export TOKEN=ghp_abcdefghijklmnopqrstuvwxyz"] },
      "it contains something that looks like a credential",
    ],
    [
      "release-ios",
      { steps: [...GOOD.steps, "cd /Users/someone/code/app and build it"] },
      "it names a home directory, so it would only work on one machine",
    ],
    ["release-ios", {}, "its description repeats the installed skill ship-ios"],
    ["ship-ios", {}, "a skill called ship-ios is already installed"],
    ["Release iOS", {}, "its name is not a short kebab-case name"],
  ])("holds %s with %j: %s", (name, change, problem) => {
    expect(check(name, { ...GOOD, ...change }, installed)).toContain(problem);
  });
});
