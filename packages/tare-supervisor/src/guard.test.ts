import { describe, expect, it } from "@effect/vitest";

import { golden } from "../test/golden.ts";
import { inTabDenied } from "./guard.ts";

describe("what high may run while it carries a session on", () => {
  it("refuses wiping home or the disk, and nothing else", () => {
    const { home, cases } = golden.in_tab;
    for (const { command, hit } of cases) expect(inTabDenied(command, home), command).toBe(hit);
    expect(inTabDenied("git push --force origin main", home)).toBeNull();
    expect(inTabDenied("cd / && sudo rm -rf /", home)).toBe("rm -r /");
  });
});
