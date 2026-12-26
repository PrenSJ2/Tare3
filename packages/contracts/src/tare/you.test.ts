import { describe, expect, it } from "vite-plus/test";

import { tareTraitExcerpt, tareTraitQuotes } from "./you.ts";

describe("a trait's quotes", () => {
  it("round-trip through the excerpt, one to a line", () => {
    const evidence = [
      { project: "shop", quote: 'no, I said "never"\npush to main' },
      { project: "tare [t3]", quote: "ask me first" },
    ];
    const excerpt = tareTraitExcerpt(evidence);
    expect(excerpt).toBe('[shop] "no, I said "never" push to main"\n[tare t3] "ask me first"');
    expect(tareTraitQuotes(excerpt)).toEqual([
      { project: "shop", quote: 'no, I said "never" push to main' },
      { project: "tare t3", quote: "ask me first" },
    ]);
  });

  it("fits the cap by shortening long quotes, then by dropping the last", () => {
    const long = "word ".repeat(200).trim();
    const excerpt = tareTraitExcerpt([
      { project: "a", quote: long },
      { project: "b", quote: "short one" },
      { project: "c", quote: long },
    ]);
    expect(excerpt.length).toBeLessThanOrEqual(600);
    const quotes = tareTraitQuotes(excerpt);
    expect(quotes.map((quote) => quote.project)).toEqual(["a", "b", "c"]);
    expect(quotes[1]?.quote).toBe("short one");
    expect(quotes[0]?.quote.endsWith("…")).toBe(true);
    expect(long.startsWith(quotes[0]!.quote.slice(0, -1))).toBe(true);

    const many = Array.from({ length: 30 }, (_, index) => ({ project: `p${index}`, quote: long }));
    const cut = tareTraitQuotes(tareTraitExcerpt(many));
    expect(cut.length).toBeLessThan(30);
    expect(cut.every((quote) => quote.quote.length >= 20)).toBe(true);
  });

  it("reads an excerpt in no such form as quotes with no project", () => {
    expect(tareTraitQuotes("just what they said\n\n")).toEqual([
      { project: "", quote: "just what they said" },
    ]);
    expect(tareTraitQuotes(null)).toEqual([]);
  });
});
