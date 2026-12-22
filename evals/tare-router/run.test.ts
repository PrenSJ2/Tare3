import { expect, it } from "vite-plus/test";

import { cases, type HowCase, type WhereCase } from "./cases.ts";
import { howOutcome, question, whereOutcome } from "./grade.ts";

const where = (id: string) => cases.find((entry): entry is WhereCase => entry.id === id)!;
const how = (id: string) => cases.find((entry): entry is HowCase => entry.id === id)!;
const judged = (id: string, reply: object) => {
  const entry = where(id);
  return entry.passes(whereOutcome(entry, JSON.stringify(reply)));
};

it("puts every case to a model: no rule answers one first", () => {
  for (const entry of cases) expect(question(entry), entry.id).not.toBeNull();
});

it("passes a route on where the work would start", () => {
  expect(judged("subject-names-the-project", { choice: "project", project: "ledgerd" })).toBe(true);
  expect(judged("subject-names-the-project", { choice: "project", project: "shopfront" })).toBe(
    false,
  );
  // A project the model made up is never started in: the developer is asked.
  expect(judged("subject-names-the-project", { choice: "project", project: "billing" })).toBe(
    false,
  );
  expect(judged("two-projects-fit", { choice: "unsure", candidates: ["shopfront"] })).toBe(true);
  expect(judged("two-projects-fit", { choice: "project", project: "shopfront" })).toBe(false);
  expect(judged("something-new", { choice: "new", new_name: "receipt-renamer" })).toBe(true);
  expect(judged("a-general-question", { choice: "none" })).toBe(true);
  expect(judged("a-general-question", { choice: "new", new_name: "mutex-notes" })).toBe(false);
  expect(judged("a-general-question", { choice: "project", project: "shopfront" })).toBe(false);
});

it("reads an unreadable reply as undecided, which only the unsure case accepts", () => {
  expect(where("two-projects-fit").passes(whereOutcome(where("two-projects-fit"), "no"))).toBe(
    true,
  );
  expect(where("something-new").passes(whereOutcome(where("something-new"), "no"))).toBe(false);
});

it("passes an approach on the one the session would be given", () => {
  const bug = how("a-bug-to-reproduce");
  expect(bug.passes(howOutcome('{"approach": "tdd", "learn": true, "why": "a bug"}'))).toBe(true);
  expect(bug.passes(howOutcome('{"approach": "direct", "learn": false}'))).toBe(false);
  const small = how("a-small-change");
  expect(small.passes(howOutcome('{"approach": "direct", "learn": false}'))).toBe(true);
  expect(small.passes(howOutcome('{"approach": "workflow", "learn": false}'))).toBe(false);
  expect(small.passes(howOutcome('{"approach": "carefully"}'))).toBe(false);
});
