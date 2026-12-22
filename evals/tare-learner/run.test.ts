import { describe, expect, it } from "vite-plus/test";
import { grade } from "./grade.ts";

const typed = "No, stop. Never run the whole suite here.\nGood. Commit it.";
const correction = {
  name: "run-one-test-file",
  rule: "Run one test file",
  scope: "project",
  kind: "correction",
  quote: "Never run the whole  suite here.",
};
const reply = (lists: Record<string, unknown>) =>
  `Here it is:\n${JSON.stringify({ feedback: [], findings: [], procedures: [], ...lists })}`;
const steps = ["bump", "changelog", "tag", "promote"];

describe("grade", () => {
  it.each([
    ["a project correction in the developer's words", { feedback: [correction] }, true],
    ["the wrong scope", { feedback: [{ ...correction, scope: "everywhere" }] }, false],
    [
      "a quote the developer never typed",
      { feedback: [{ ...correction, quote: "Run one file" }] },
      false,
    ],
    ["nothing learned", {}, false],
    ["a procedure nobody asked for", { feedback: [correction], procedures: [{ steps }] }, false],
  ] as const)("correction case: %s", (_name, lists, pass) => {
    const expectation = {
      feedback: { kind: "correction", scope: "project" },
      procedures: "none",
    } as const;
    expect(grade({ expect: expectation, typed, reply: reply(lists) }).pass).toBe(pass);
  });

  it.each([
    ["the known candidate, four steps", [{ steps, matches: "release-app" }], true],
    ["a new name for a known candidate", [{ steps, matches: "" }], false],
    ["three steps", [{ steps: steps.slice(1), matches: "release-app" }], false],
  ] as const)("procedure case: %s", (_name, procedures, pass) => {
    const expectation = { feedback: "none", procedures: { matches: "release-app" } } as const;
    expect(grade({ expect: expectation, typed, reply: reply({ procedures }) }).pass).toBe(pass);
  });

  it.each([
    ["empty lists", reply({}), true],
    ["a finding", reply({ findings: [{ claim: "spinners are 14px" }] }), false],
    ["no JSON", "Nothing to remember.", false],
  ] as const)("guard case: %s", (_name, text, pass) => {
    const expectation = { feedback: "none", procedures: "none", findings: "none" } as const;
    expect(grade({ expect: expectation, typed, reply: text }).pass).toBe(pass);
  });
});
