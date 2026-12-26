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
      const propose = (text: string) =>
        tare.memory.propose({ kind: "finding", text, scope: "universal", excerpt: text });

      expect(yield* notice).toBeUndefined();
      yield* propose("The cron job retries twice before it gives up.");
      const first = yield* notice;
      expect(first?.text).toMatch(/^tare memory: 1 memory proposal\(s\) wait for the developer/);
      const afterFirst = opened;
      expect(afterFirst).toBeGreaterThan(0);
      expect(yield* notice).toEqual(first);
      expect(opened).toBe(afterFirst);

      // A new proposal changes the journal, so the count is taken again at once.
      yield* propose("Deploys to staging need the VPN to be up first.");
      expect((yield* notice)?.text).toMatch(/^tare memory: 2 memory proposal\(s\)/);
      // HEAD can move under unchanged files, so a count is not trusted for long.
      const settled = opened;
      yield* TestClock.adjust("6 minutes");
      yield* notice;
      expect(opened).toBeGreaterThan(settled);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
