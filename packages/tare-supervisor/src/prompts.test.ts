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
  TRAITS_NEVER_HOLD,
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

  // Tare3's own block is taken out before the comparison.
  it("add how the developer works everywhere to the Python's render, and nothing else", () => {
    const personas = new Set<boolean>();
    for (const { prompt, ...fields } of golden.review_prompt) {
      const block = everywhereBlock(fields.profile, YOU);
      const persona = fields.profile.trim() !== "";
      personas.add(persona);
      expect(block).toContain(YOU);
      expect(block.includes("the repository's profile wins")).toBe(persona);
      expect(block).not.toContain(TRAITS_NEVER_HOLD);
      const rendered = reviewPrompt({ ...fields, you: YOU });
      // With no profile of the repository's, the reviewer's own stand-in line still leads.
      expect(rendered.includes(`${REVIEW_NO_PROFILE}${block}`)).toBe(!persona);
      expect(rendered.replace(block, "")).toBe(prompt);
      expect(reviewPrompt({ ...fields, you: " \n" })).toBe(prompt);
    }
    for (const { prompt, ...fields } of golden.ending_prompt) {
      const profile = fields.profile ?? "";
      const persona = profile.trim() !== "";
      personas.add(persona);
      const ending = (you: string) =>
        endingPrompt({
          project: fields.project,
          round: fields.round_ ?? 1,
          transcript: fields.transcript ?? "",
          profile,
          you,
          opening: fields.opening,
          state: fields.state ?? "",
          tail: fields.tail,
          history: fields.history ?? "",
          agenda: fields.agenda ?? "",
        }).replace(SELF_HOLD_RULE, "");
      const block = everywhereBlock(profile, YOU, TRAITS_NEVER_HOLD);
      // The judge at high is told that no trait is a reason to stop.
      expect(block).toContain('never by themselves a reason for "waiting", "finished" or "yours"');
      expect(ending(YOU).includes(`${ENDING_NO_PROFILE}${block}`)).toBe(!persona);
      expect(ending(YOU)).not.toContain("reviews before accepting");
      expect(ending(YOU).replace(block, "")).toBe(prompt);
      expect(ending("")).toBe(prompt);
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
