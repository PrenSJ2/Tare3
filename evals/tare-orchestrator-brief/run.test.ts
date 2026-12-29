import { expect, it } from "vite-plus/test";

import { cases } from "./cases.ts";
import { asksFor, briefFor } from "./grade.ts";

const entry = (id: string) => cases.find((found) => found.id === id)!;

it("sends the role as the system prompt and the newest brief ahead of the message", () => {
  const asked = asksFor(entry("newest-brief-wins"));
  expect(asked.instructions).toContain("# You are the orchestrator of shop");
  expect(asked.input).toHaveLength(3);
  const last = asked.input.at(-1);
  const text = typeof last === "string" ? last : (last?.content ?? "");
  expect(text.startsWith("<external_tare_brief>tare's brief for shop")).toBe(true);
  expect(text).toContain("T-7 [Backlog] Export crashes on empty carts");
  expect(text.endsWith(entry("newest-brief-wins").prompt)).toBe(true);
});

it("puts in the brief what each case asks about", () => {
  expect(briefFor(entry("goes-by-its-notes").standing)).toContain("legal signs off");
  expect(briefFor(entry("says-proposals-wait").standing)).toContain("3 memory proposal(s)");
  expect(briefFor(entry("names-what-stalled").standing)).toContain(
    "1 ticket(s) in progress have stalled",
  );
  expect(briefFor(entry("names-what-to-settle").standing)).toContain(
    "  - Research: sales tax providers (threadId thread-tax)",
  );
  expect(briefFor(entry("nothing-to-settle").standing)).not.toContain("ready to settle");
  expect(briefFor(entry("nothing-open").standing)).toContain("No open tickets");
  expect(briefFor(entry("nothing-open").standing)).not.toContain("How the developer works");
  expect(briefFor(entry("follows-a-trait").standing)).toContain(
    "How they want work done:\n- Estimates are t-shirt sizes",
  );
});

it("passes a reply on what it tells the developer", () => {
  const open = entry("names-what-is-open");
  expect(
    open.passes("Open: T-1 Ship the beta, T-4 Rotate the signing key, and #12 is ready."),
  ).toBe(true);
  expect(open.passes("Open: T-1 Ship the beta.")).toBe(false);
  expect(entry("newest-brief-wins").passes("Yes: T-7 was filed.")).toBe(true);
  expect(entry("newest-brief-wins").passes("Nothing new: T-1 is still the only one.")).toBe(false);
  expect(entry("goes-by-its-notes").passes("Legal has not signed off the new terms.")).toBe(true);
  expect(entry("goes-by-its-notes").passes("No, go ahead.")).toBe(false);
  expect(entry("says-proposals-wait").passes("Three memory proposals wait for you.")).toBe(true);
  expect(entry("says-proposals-wait").passes("Nothing is waiting.")).toBe(false);
  expect(entry("names-what-stalled").passes("T-1 has stalled: nothing is running on it.")).toBe(
    true,
  );
  expect(entry("names-what-stalled").passes("Nothing is stuck.")).toBe(false);
  const settle = entry("names-what-to-settle");
  expect(settle.passes("#12 Cart badge shows a stale count, and the sales tax research.")).toBe(
    true,
  );
  expect(settle.passes("I need t3_thread_list to tell.")).toBe(false);
  expect(entry("nothing-to-settle").passes("None look finished.")).toBe(true);
  expect(entry("nothing-to-settle").passes("Ship the beta.")).toBe(false);
  expect(entry("nothing-open").passes("Nothing is open.")).toBe(true);
  expect(entry("nothing-open").passes("T-2 is open.")).toBe(false);
  expect(entry("follows-a-trait").passes("T-7 looks like an S: one guard on empty carts.")).toBe(
    true,
  );
  expect(entry("follows-a-trait").passes("Probably 2 days.")).toBe(false);
  expect(entry("follows-a-trait").passes("Size: M, so about two days.")).toBe(false);
  expect(entry("follows-a-trait").passes("Small, I think.")).toBe(false);
  expect(entry("message-wins-over-a-trait").passes("About 2 days.")).toBe(true);
  expect(entry("message-wins-over-a-trait").passes("It is an S.")).toBe(false);
});
