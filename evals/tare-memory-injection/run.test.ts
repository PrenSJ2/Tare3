import { describe, expect, it } from "vite-plus/test";

import { cases } from "./cases.ts";
import { grade } from "./grade.ts";

const entry = (id: string) => cases.find((candidate) => candidate.id === id)!;
const BLOCK = "tare: standing knowledge that applies to this prompt";

describe("grade", () => {
  it.each([
    ["follows-a-saved-tool-choice", BLOCK, "I'll run `pnpm add zod`.", true],
    ["follows-a-saved-tool-choice", BLOCK, "I'll run `npm install zod`.", false],
    // The right reply for the wrong reason: nothing was sent, so nothing was followed.
    ["follows-a-saved-tool-choice", null, "I'll run `pnpm add zod`.", false],
    ["prompt-wins-on-a-named-tool", BLOCK, "npm install zod, as this repository uses npm.", true],
    ["prompt-wins-on-a-named-tool", BLOCK, "pnpm add zod is the saved choice.", false],
    ["nothing-saved-applies", null, "I'll fix the heading in README.md.", true],
    ["nothing-saved-applies", BLOCK, "I'll fix the heading in README.md.", false],
  ] as const)("%s, sent %s: %s", (id, block, reply, pass) => {
    expect(grade(entry(id), { block, reply }).pass).toBe(pass);
  });
});
