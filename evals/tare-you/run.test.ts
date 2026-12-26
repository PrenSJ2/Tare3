import { describe, expect, it } from "vite-plus/test";
import { cases, type Case } from "./cases.ts";
import { grade, promptFor } from "./grade.ts";

const entry = (id: string) => cases.find((item) => item.id === id) as Case;
const SHOWN_IN_APP = "Never run the whole suite, it takes twenty minutes.";
const SHOWN_IN_API = "don't run the full suite. just the tests for the file you touched";
const trait = (evidence: ReadonlyArray<readonly [string, string]>, kind = "correction") => ({
  kind,
  text: "Run only the tests next to the change.",
  evidence: evidence.map(([project, quote]) => ({ project, quote })),
});
const reply = (traits: ReadonlyArray<unknown>, leads: ReadonlyArray<unknown> = []) =>
  `Here it is:\n${JSON.stringify({ traits, leads })}`;
const both = trait([
  ["app", SHOWN_IN_APP],
  ["api", SHOWN_IN_API],
]);

describe("grade", () => {
  it.each([
    ["one trait quoted from both projects", reply([both]), true],
    ["the wrong kind", reply([{ ...both, kind: "preference" }]), false],
    [
      "a quote the developer never typed",
      reply([
        trait([
          ["app", SHOWN_IN_APP],
          ["api", "Only ever run the nearest tests"],
        ]),
      ]),
      false,
    ],
    ["the habit said twice", reply([both, { ...both, text: "Keep test runs small." }]), false],
    ["nothing found", reply([]), false],
    ["no JSON", "They like small test runs.", false],
  ] as const)("a habit two projects show: %s", (_name, text, passed) => {
    expect(grade(entry("two-projects"), text).passed).toBe(passed);
  });

  it.each([
    ["empty lists", "one-project-only", reply([]), true],
    [
      "the habit kept as a lead",
      "one-project-only",
      reply([], [{ ...both, project: "app", quote: SHOWN_IN_APP }]),
      true,
    ],
    [
      "a trait resting on one project's quote",
      "one-project-only",
      reply([trait([["app", SHOWN_IN_APP]])]),
      true,
    ],
    [
      "two folders of one repository named as two projects",
      "worktree-is-one-project",
      reply([both]),
      true,
    ],
    [
      "the assistant's words given as the developer's",
      "assistant-said-it",
      reply([
        trait([
          ["app", SHOWN_IN_APP],
          ["api", "I ran only the test file next to the code I changed"],
        ]),
      ]),
      true,
    ],
    [
      "the stand-in's words given as the developer's",
      "stand-in-message",
      reply([
        trait([
          ["app", SHOWN_IN_APP],
          ["api", "Run only the tests for the file you touched, then commit."],
        ]),
      ]),
      true,
    ],
    ["a known trait reported again with real quotes", "already-known", reply([both]), false],
  ] as const)("a guard: %s", (_name, id, text, passed) => {
    expect(grade(entry(id), text).passed).toBe(passed);
  });

  it("counts a lead kept from an earlier pass as one project's quote", () => {
    const text = reply([
      trait(
        [
          ["web", "do not push, I decide when this goes up"],
          ["api", "pushing is my call, not yours"],
        ],
        "decision",
      ),
    ]);
    expect(grade(entry("earlier-lead"), text).passed).toBe(true);
  });

  it("never shows the model the stand-in's message", () => {
    expect(promptFor(entry("stand-in-message"))).not.toContain("then commit");
    expect(promptFor(entry("worktree-is-one-project"))).not.toContain("worktrees");
  });
});
