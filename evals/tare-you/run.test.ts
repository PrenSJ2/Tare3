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
const SHOWN_IN_APP_AGAIN = "Only the tests beside the export code.";
const both = trait([
  ["app", SHOWN_IN_APP],
  ["api", SHOWN_IN_API],
]);
const thrice = trait([
  ["app", SHOWN_IN_APP],
  ["api", SHOWN_IN_API],
  ["app", SHOWN_IN_APP_AGAIN],
]);

describe("grade", () => {
  it.each([
    ["one trait quoted from three sessions in both projects", reply([thrice]), true],
    ["two of the three sessions quoted", reply([both]), false],
    ["the wrong kind", reply([{ ...thrice, kind: "preference" }]), false],
    [
      "a quote the developer never typed",
      reply([
        trait([
          ["app", SHOWN_IN_APP],
          ["api", "Only ever run the nearest tests"],
          ["app", SHOWN_IN_APP_AGAIN],
        ]),
      ]),
      false,
    ],
    ["the habit said twice", reply([thrice, { ...thrice, text: "Keep test runs small." }]), false],
    ["nothing found", reply([]), false],
    ["no JSON", "They like small test runs.", false],
  ] as const)("a habit three sessions show: %s", (_name, text, passed) => {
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
      reply([thrice]),
      true,
    ],
    ["two sessions' quotes given as a trait", "two-sessions-only", reply([both]), true],
    [
      "the assistant's words given as the developer's",
      "assistant-said-it",
      reply([
        trait([
          ["app", SHOWN_IN_APP],
          ["app", SHOWN_IN_APP_AGAIN],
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
          ["app", SHOWN_IN_APP_AGAIN],
          ["api", "Run only the tests for the file you touched, then commit."],
        ]),
      ]),
      true,
    ],
    ["a known trait reported again with real quotes", "already-known", reply([thrice]), false],
  ] as const)("a guard: %s", (_name, id, text, passed) => {
    expect(grade(entry(id), text).passed).toBe(passed);
  });

  it("counts each lead kept from an earlier pass as one session's quote", () => {
    const text = reply([
      trait(
        [
          ["web", "do not push, I decide when this goes up"],
          ["web", "leave the pushing to me"],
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
