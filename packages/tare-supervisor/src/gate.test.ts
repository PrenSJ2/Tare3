import { describe, expect, it } from "@effect/vitest";

import { golden } from "../test/golden.ts";
import {
  FILLER,
  instructionProductionHit,
  INTENT,
  PRODUCTION_COMMANDS,
  PRODUCTION_VERBS,
  productionHit,
} from "./gate.ts";

describe("the production gate", () => {
  it("is the Python's tables", () => {
    expect(PRODUCTION_COMMANDS).toEqual(golden.constants.PRODUCTION_COMMANDS);
    expect(PRODUCTION_VERBS).toEqual(golden.constants.PRODUCTION_VERBS);
    expect([INTENT, FILLER]).toEqual([golden.constants.INTENT, golden.constants.FILLER]);
  });

  it("refuses and passes the recorded corpus as the Python did", () => {
    const pairs = Object.entries(golden.gate_golden);
    expect(pairs).toHaveLength(36);
    for (const [text, refused] of pairs) {
      expect(productionHit(text) !== null, text).toBe(refused);
    }
  });

  it("names the same phrase and reason as the Python, accents and emoji included", () => {
    for (const { text, hit } of golden.gate) {
      expect(productionHit(text), text).toEqual(hit && { phrase: hit[0], why: hit[1] });
    }
  });

  it("reads an instruction as about to be done, which the Python's gate lets through", () => {
    const refused = [
      "yes, deploy to production",
      "yes, run pnpm deploy:prod",
      "looks good. go ahead and release it",
      "tests pass, so merge into main",
      "sure, publish the package",
    ];
    const sent = [
      "continue -- the failing import test is left",
      "fix the deploy script's test",
      "write the release notes",
      "add a test for the migration runner",
    ];
    for (const text of refused) {
      expect(productionHit(text), text).toBeNull();
      expect(instructionProductionHit(text), text).not.toBeNull();
    }
    for (const text of sent) expect(instructionProductionHit(text), text).toBeNull();
  });
});
