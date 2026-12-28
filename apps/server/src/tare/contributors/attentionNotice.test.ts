import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";

import * as TareHome from "../../../testkit/TareHome.ts";

describe("attentionNotice", () => {
  it.effect("says what memory waits on, and opens no file while nothing changed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      let opened = 0;
      const counting = FileSystem.make({
        ...fs,
        readFile: (file) =>
          Effect.suspend(() => {
            opened += 1;
            return fs.readFile(file);
          }),
      });
      const tare = yield* TareHome.make().pipe(
        Effect.provideService(FileSystem.FileSystem, counting),
      );
      const notice = tare.threads
        .turnContext({
          thread: { tags: [] },
          threadId: "thread-1",
          driver: "codex",
          nativeThreadId: null,
          cwd: tare.root,
          prompt: "carry on",
        })
        .pipe(Effect.map((entries) => entries.find((entry) => entry.key === "tare_attention")));
      // Raised in three conversations, with a number its evidence does not show: tare leaves
      // that one for the developer.
      const propose = (text: string) =>
        tare.memory.propose({
          kind: "finding",
          text,
          scope: "universal",
          excerpt: "what the session saw",
          source: "sess-1",
          sources: ["sess-1", "sess-2", "sess-3"],
        });

      expect(yield* notice).toBeUndefined();
      // One conversation's proposal waits for more of them, and asks nothing of the developer.
      yield* tare.memory.propose({
        kind: "finding",
        text: "The cache warms itself on boot.",
        scope: "universal",
      });
      expect(yield* notice).toBeUndefined();
      yield* propose("The cron job retries 2 times before it gives up.");
      const first = yield* notice;
      expect(first?.text).toMatch(/^tare memory: 1 memory proposal\(s\) wait for the developer/);
      const afterFirst = opened;
      expect(afterFirst).toBeGreaterThan(0);
      expect(yield* notice).toEqual(first);
      expect(opened).toBe(afterFirst);

      // A new proposal changes the journal, so the count is taken again at once.
      yield* propose("Deploys to staging need 3 VPN hops to be up first.");
      expect((yield* notice)?.text).toMatch(/^tare memory: 2 memory proposal\(s\)/);
      // HEAD can move under unchanged files, so a count is not trusted for long.
      const settled = opened;
      yield* TestClock.adjust("6 minutes");
      yield* notice;
      expect(opened).toBeGreaterThan(settled);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
