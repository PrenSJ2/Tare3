import { describe, expect, it } from "vite-plus/test";

import { outlineReply } from "./replyOutline.ts";

const filler = (words: number) => `More ${Array.from({ length: words }, () => "detail").join(" ")}`;

describe("outlineReply", () => {
  it("leaves a short reply whole", () => {
    expect(outlineReply(`**Done.** ${filler(40)}`)).toBeNull();
  });

  it("folds each paragraph to opening sentences long enough to carry the point", () => {
    const reply = [
      `**#973 merged as \`085e06a7\` and #964 is closed.** Verified on main. ${filler(80)}`,
      `It also corrected three figures I relayed as fact: the count was 126 not 110. ${filler(80)}`,
      `The script printed \`done: 0 row(s) written\` and exited, e.g. with no rows. ${filler(80)}`,
      "Short closing line.",
    ].join("\n\n");

    expect(outlineReply(reply)?.map((section) => section.summary)).toEqual([
      "**#973 merged as `085e06a7` and #964 is closed.** Verified on main.",
      "It also corrected three figures I relayed as fact: the count was 126 not 110.",
      "The script printed `done: 0 row(s) written` and exited, e.g. with no rows.",
      null,
    ]);
  });

  it("keeps lists, code and tables with the paragraph that introduces them", () => {
    const reply = [
      `First point. ${filler(80)}`,
      "```ts\nconst a = 1;\n\nconst b = 2;\n```",
      `Second point. ${filler(80)}`,
      "- one\n- two",
      "| a | b |\n| - | - |\n| 1 | 2 |",
      `Third point. ${filler(80)}`,
    ].join("\n\n");

    const sections = outlineReply(reply);
    expect(sections?.map((section) => section.summary)).toEqual([
      expect.stringMatching(/^First point\. More detail .*…$/),
      expect.stringMatching(/^Second point\. More detail .*…$/),
      expect.stringMatching(/^Third point\. More detail .*…$/),
    ]);
    expect(sections?.[0]?.markdown).toContain("const b = 2;");
    expect(sections?.[1]?.markdown).toContain("| 1 | 2 |");
    expect(sections?.map((section) => section.markdown).join("\n\n")).toBe(reply);
  });

  it("uses headings as the sections when the reply has them", () => {
    const reply = [
      `Opening line. ${filler(60)}`,
      `## What **changed**\n${filler(80)}`,
      `### A detail\n\n${filler(40)}`,
      `## What is left\n\n${filler(80)}`,
    ].join("\n\n");

    expect(outlineReply(reply)?.map((section) => section.summary)).toEqual([
      expect.stringMatching(/^Opening line\. More detail .*…$/),
      "**What changed**",
      "**What is left**",
    ]);
  });

  it("cuts a long first sentence at a word and closes open bold", () => {
    const reply = Array.from(
      { length: 4 },
      () =>
        `A **very ${filler(60).toLowerCase()} long sentence with [a link](https://example.com/a.b) inside`,
    ).join("\n\n");

    const summary = outlineReply(reply)?.[0]?.summary ?? "";
    expect(summary.endsWith("…**")).toBe(true);
    expect(summary.length).toBeLessThan(210);
  });
});
