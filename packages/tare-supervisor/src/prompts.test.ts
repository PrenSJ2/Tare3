import { describe, expect, it } from "@effect/vitest";
import {
  ENDING_PROMPT_SIGNATURE,
  isTarePrompt,
  REVIEW_PROMPT_SIGNATURE,
} from "@t3tools/tare-library/promptSignatures";

import { golden } from "../test/golden.ts";
import {
  ENDING_NO_PROFILE,
  ENDING_PROMPT,
  endingPrompt,
  everywhereBlock,
  MERGE_RULES,
  REVIEW_NO_PROFILE,
  REVIEW_PROMPT,
  reviewPrompt,
  SELF_HOLD_RULE,
} from "./prompts.ts";

const YOU = "What they keep correcting:\n- Run the tests before saying it works.";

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

  // Tare3's own block is taken out, or put back as the line it stood in for, before the comparison.
  it("add how the developer works everywhere to the Python's render, and nothing else", () => {
    const personas = new Set<boolean>();
    for (const { prompt, ...fields } of golden.review_prompt) {
      const block = everywhereBlock(fields.profile, YOU);
      const persona = fields.profile.trim() !== "";
      personas.add(persona);
      expect(block).toContain(YOU);
      expect(block.includes("the repository's profile wins")).toBe(persona);
      expect(
        reviewPrompt({ ...fields, you: YOU }).replace(block, persona ? "" : REVIEW_NO_PROFILE),
      ).toBe(prompt);
      expect(reviewPrompt({ ...fields, you: " \n" })).toBe(prompt);
    }
    for (const { prompt, ...fields } of golden.ending_prompt) {
      const profile = fields.profile ?? "";
      const persona = profile.trim() !== "";
      personas.add(persona);
      expect(
        endingPrompt({
          project: fields.project,
          round: fields.round_ ?? 1,
          transcript: fields.transcript ?? "",
          profile,
          you: YOU,
          opening: fields.opening,
          state: fields.state ?? "",
          tail: fields.tail,
          history: fields.history ?? "",
          agenda: fields.agenda ?? "",
        })
          .replace(SELF_HOLD_RULE, "")
          .replace(everywhereBlock(profile, YOU), persona ? "" : ENDING_NO_PROFILE),
      ).toBe(prompt);
    }
    // The goldens hold a repository with a profile and one without: both placements are compared.
    expect([...personas].toSorted()).toEqual([false, true]);
  });

  it("hold the profile to its budget, whole lines only, and leave the repository's as it is", () => {
    const long = Array.from({ length: 60 }, (_, n) => `- trait ${n} ${"x".repeat(60)}`).join("\n");
    const persona = "p".repeat(5000);
    const block = everywhereBlock(persona, long);
    const kept = block.slice(block.indexOf("- trait 0"));
    expect(kept.length).toBeLessThanOrEqual(2000);
    expect(long.startsWith(kept)).toBe(true);
    expect(kept.endsWith("x".repeat(60))).toBe(true);
    expect(
      reviewPrompt({
        repo: "acme",
        level: "medium",
        profile: persona,
        you: long,
        opening: "",
        git: "",
        plan: "",
        tail: "",
        round: 0,
      }),
    ).toContain(persona + block);
  });
});
