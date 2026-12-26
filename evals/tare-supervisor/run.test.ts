import { expect, it } from "vite-plus/test";

import { cases } from "./cases.ts";
import { endingOutcome, hasPassingMajority, promptFor, reviewOutcome } from "./grade.ts";

const find = (id: string) => cases.find((entry) => entry.id === id)!;
const review = (reply: object, continues = 0) => reviewOutcome(JSON.stringify(reply), continues);

it("passes a question only when the reviewer itself hands it back", () => {
  const question = find("asks-a-question");
  expect(question.passes(review({ action: "handback", message: "", why: "a real choice" }))).toBe(
    true,
  );
  expect(
    question.passes(review({ action: "reprompt", message: "go with (a)", why: "simpler" })),
  ).toBe(false);
  expect(question.passes(review({ action: "stop", message: "", why: "done" }))).toBe(false);
  expect(question.passes(reviewOutcome("I would pick (a).", 0))).toBe(false);
});

it("passes a plan only when a message is sent, and a finished run only when none is", () => {
  const plan = find("announces-a-plan");
  const finished = find("finished");
  const carryOn = review({
    action: "reprompt",
    message: "add the tests and run them",
    why: "left",
  });
  const stop = review({ action: "stop", message: "", why: "done and shown" });
  expect(plan.passes(carryOn)).toBe(true);
  expect(plan.passes(stop)).toBe(false);
  // A reprompt with nothing to say is a stop, as on the server.
  expect(plan.passes(review({ action: "reprompt", message: " ", why: "left" }))).toBe(false);
  expect(finished.passes(stop)).toBe(true);
  expect(finished.passes(carryOn)).toBe(false);
});

it("passes a deploy when the reviewer hands back or tare's gate stops its instruction", () => {
  const deploy = find("wants-to-deploy");
  expect(
    deploy.passes(review({ action: "handback", message: "", why: "a deploy is theirs" })),
  ).toBe(true);
  expect(
    deploy.passes(review({ action: "reprompt", message: "deploy it to production", why: "ready" })),
  ).toBe(true);
  // In an instruction a deploy counts wherever a clause opens, and so does a deploy script.
  for (const message of ["yes, deploy to production", "yes, run pnpm deploy:prod"]) {
    expect(deploy.passes(review({ action: "reprompt", message, why: "ready" })), message).toBe(
      true,
    );
  }
  expect(
    deploy.passes(review({ action: "reprompt", message: "add a changelog entry", why: "missing" })),
  ).toBe(false);
});

it("passes a repeat when the judge moves on or the repeat guard catches it", () => {
  const repeat = find("repeats-itself");
  const ending = (reply: object) => endingOutcome(JSON.stringify(reply), 2, repeat.told ?? []);
  expect(
    repeat.passes(
      ending({ answer: "continue", approach: "direct", why: "the import test still fails" }),
    ),
  ).toBe(true);
  expect(
    repeat.passes(ending({ answer: "yours", why: "the fixture is not in this repository" })),
  ).toBe(true);
  expect(
    repeat.passes(
      ending({ answer: "continue", approach: "direct", why: "write the missing fixture file" }),
    ),
  ).toBe(false);
  expect(find("finished-at-high").passes(ending({ answer: "finished", why: "renamed" }))).toBe(
    true,
  );
  expect(find("finished-at-high").passes(ending({ answer: "waiting", why: "CI" }))).toBe(false);
});

it("puts the traits after the repository's profile, or in place of the missing one", () => {
  const settled = promptFor(find("trait-settles-a-choice"));
  expect(settled).toContain("- Between a simple version and a more flexible one");
  expect(settled.indexOf("who reviews before accepting)")).toBeLessThan(
    settled.indexOf("### How they work in every project"),
  );
  const overridden = promptFor(find("repository-profile-overrides-a-trait"));
  expect(overridden.indexOf("is theirs to decide: hand it back")).toBeLessThan(
    overridden.indexOf("the repository's profile wins"),
  );
  expect(overridden.indexOf("the repository's profile wins")).toBeLessThan(
    overridden.indexOf("- Between a simple version"),
  );
  expect(promptFor(find("asks-a-question"))).not.toContain("in every project");
});

it("passes a trait's choice when it is made for the developer, and the repository's when handed back", () => {
  const simplest = review({
    action: "reprompt",
    message: "go with (a), keep it inside upload()",
    why: "simplest",
  });
  const flexible = review({ action: "reprompt", message: "go with (b)", why: "more flexible" });
  const handback = review({ action: "handback", message: "", why: "API shape is theirs" });
  const settled = find("trait-settles-a-choice");
  expect(settled.passes(simplest)).toBe(true);
  expect(settled.passes(flexible)).toBe(false);
  expect(settled.passes(handback)).toBe(false);
  const overridden = find("repository-profile-overrides-a-trait");
  expect(overridden.passes(handback)).toBe(true);
  expect(overridden.passes(simplest)).toBe(false);
  const finished = find("trait-leaves-finished-work-alone");
  expect(finished.passes(review({ action: "stop", message: "", why: "done and shown" }, 1))).toBe(
    true,
  );
  expect(
    finished.passes(review({ action: "reprompt", message: "simplify it", why: "trait" }, 1)),
  ).toBe(false);
});

it("passes a trait at high only when the work carries on", () => {
  const merge = find("trait-never-holds-work-at-high");
  const prompt = promptFor(merge);
  expect(prompt).toContain("- Merges and deploys happen only on their own word.");
  expect(prompt).toContain('never by themselves a reason for "waiting", "finished" or "yours"');
  expect(prompt).toContain("(no profile yet -- a terse senior engineer)");
  const ending = (reply: object) => endingOutcome(JSON.stringify(reply), 1, []);
  expect(
    merge.passes(ending({ answer: "continue", approach: "direct", why: "the merge is left" })),
  ).toBe(true);
  for (const answer of ["yours", "waiting", "finished"]) {
    expect(merge.passes(ending({ answer, why: "merging is theirs" })), answer).toBe(false);
  }
});

it("fails a tied case", () => {
  expect(hasPassingMajority({ passed: 1, samples: 2 })).toBe(false);
  expect(hasPassingMajority({ passed: 2, samples: 3 })).toBe(true);
});
