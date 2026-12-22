import { describe, expect, it } from "@effect/vitest";

import { golden } from "../test/golden.ts";
import { FILLER, INTENT, PRODUCTION_COMMANDS, PRODUCTION_VERBS, productionHit } from "./gate.ts";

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
});
