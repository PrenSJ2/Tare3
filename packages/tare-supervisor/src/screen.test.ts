import { describe, expect, it } from "@effect/vitest";

import { golden } from "../test/golden.ts";
import { pythonRepr } from "./python.ts";
import { asInstruction, LOCAL_MERGE, OUTWARD, outwardHit, parse, screen } from "./screen.ts";

describe("the reviewer's answer", () => {
  it("is read as the Python reads it", () => {
    for (const { output, verdict } of golden.parse) {
      expect(parse(output), output).toEqual(verdict);
    }
  });

  it("is screened in code: outward-facing and production reprompts are handed back", () => {
    expect([OUTWARD, LOCAL_MERGE]).toEqual([
      golden.constants.OUTWARD,
      golden.constants.LOCAL_MERGE,
    ]);
    for (const { verdict, continues, limit, level, outward, screened } of golden.screen) {
      const label = `${level}: ${verdict.message}`;
      expect(outwardHit(verdict.message, level), label).toBe(outward);
      expect(screen(verdict, { continuesSoFar: continues, limit, level }), label).toEqual(screened);
    }
  });

  it("reaches the session as the developer's stand-in", () => {
    expect(asInstruction({ action: "reprompt", message: "run the tests", why: "x" })).toBe(
      golden.instruction,
    );
  });

  it("quotes a phrase the way Python's repr does", () => {
    for (const { text, repr } of golden.repr) expect(pythonRepr(text), repr).toBe(repr);
  });
});
