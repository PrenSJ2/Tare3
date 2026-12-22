#!/usr/bin/env node
import { sampleRun } from "../shared/sampleRun.ts";
import { cases } from "./cases.ts";
import { howOutcome, question, whereOutcome } from "./grade.ts";

await sampleRun({
  cases,
  asks: (entry) => ({ input: question(entry) ?? "" }),
  grade: (entry, reply) => {
    if (entry.asks === "how") {
      const chosen = howOutcome(reply);
      return { passed: entry.passes(chosen), got: chosen.approach, why: chosen.why };
    }
    const decision = whereOutcome(entry, reply);
    return {
      passed: entry.passes(decision),
      got: `${decision.kind} ${decision.project ?? ""}`.trim(),
      why: decision.reason,
    };
  },
});
