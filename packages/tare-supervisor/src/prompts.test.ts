import { describe, expect, it } from "@effect/vitest";

import { golden } from "../test/golden.ts";
import {
  ENDING_PROMPT,
  endingPrompt,
  MERGE_RULES,
  REVIEW_PROMPT,
  reviewPrompt,
} from "./prompts.ts";

describe("the supervisor's prompts", () => {
  it("are the Python's templates, character for character", () => {
    expect({ REVIEW_PROMPT, ENDING_PROMPT, MERGE_RULES }).toEqual({
      REVIEW_PROMPT: golden.constants.REVIEW_PROMPT,
      ENDING_PROMPT: golden.constants.ENDING_PROMPT,
      MERGE_RULES: golden.constants.MERGE_RULES,
    });
  });

  it("render the review as the Python does", () => {
    for (const { prompt, ...fields } of golden.review_prompt) {
      expect(reviewPrompt(fields)).toBe(prompt);
    }
  });

  it("render the ending judge's question as the Python does", () => {
    for (const { prompt, ...fields } of golden.ending_prompt) {
      expect(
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
        }),
      ).toBe(prompt);
    }
  });
});
