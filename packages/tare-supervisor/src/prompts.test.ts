import { describe, expect, it } from "@effect/vitest";
import {
  ENDING_PROMPT_SIGNATURE,
  isTarePrompt,
  REVIEW_PROMPT_SIGNATURE,
} from "@t3tools/tare-library/promptSignatures";

import { golden } from "../test/golden.ts";
import {
  ENDING_PROMPT,
  endingPrompt,
  MERGE_RULES,
  REVIEW_PROMPT,
  reviewPrompt,
  SELF_HOLD_RULE,
} from "./prompts.ts";

describe("the supervisor's prompts", () => {
  it("are the Python's templates, character for character", () => {
    expect({ REVIEW_PROMPT, ENDING_PROMPT, MERGE_RULES }).toEqual({
      REVIEW_PROMPT: golden.constants.REVIEW_PROMPT,
      ENDING_PROMPT: golden.constants.ENDING_PROMPT,
      MERGE_RULES: golden.constants.MERGE_RULES,
    });
  });

  it("open with the signatures tare knows its own prompts by", () => {
    expect(REVIEW_PROMPT.startsWith(REVIEW_PROMPT_SIGNATURE)).toBe(true);
    expect(ENDING_PROMPT.startsWith(ENDING_PROMPT_SIGNATURE)).toBe(true);
    expect(isTarePrompt(ENDING_PROMPT)).toBe(true);
  });

  it("render the review as the Python does", () => {
    for (const { prompt, ...fields } of golden.review_prompt) {
      expect(reviewPrompt(fields)).toBe(prompt);
    }
  });

  it("render the ending judge's question as the Python does", () => {
    expect(
      endingPrompt({
        project: "acme",
        round: 1,
        transcript: "",
        profile: "",
        opening: "",
        state: "",
        tail: "",
        history: "",
        agenda: "",
      }),
    ).toContain(SELF_HOLD_RULE);
    for (const { prompt, ...fields } of golden.ending_prompt) {
      expect(
        // The one rule the Python does not have is taken out before the comparison.
        endingPrompt({
          project: fields.project,
          round: fields.round_ ?? 1,
          transcript: fields.transcript ?? "",
          profile: fields.profile ?? "",
          opening: fields.opening,
          state: fields.state ?? "",
          tail: fields.tail,
          history: fields.history ?? "",
          agenda: fields.agenda ?? "",
        }).replace(SELF_HOLD_RULE, ""),
      ).toBe(prompt);
    }
  });
});
