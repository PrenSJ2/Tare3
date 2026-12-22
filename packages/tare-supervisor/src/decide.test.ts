import { describe, expect, it } from "@effect/vitest";

import { golden } from "../test/golden.ts";
import { ASKING, CONTINUE_INSTRUCTION, decide, OUTSTANDING } from "./decide.ts";

describe("the fallback reading of a session's last message", () => {
  it("carries on, or says why not, as the Python does", () => {
    expect({ ASKING, OUTSTANDING, CONTINUE_INSTRUCTION }).toEqual({
      ASKING: golden.constants.ASKING,
      OUTSTANDING: golden.constants.OUTSTANDING,
      CONTINUE_INSTRUCTION: golden.constants.CONTINUE_INSTRUCTION,
    });
    for (const { text, continues, keep_going, reason, instruction } of golden.decide) {
      expect(decide(text, continues), `${continues}: ${text}`).toEqual({
        keepGoing: keep_going,
        reason,
        instruction,
      });
    }
  });
});
