import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import type { TidyEntry } from "@t3tools/tare-library/tidy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as TareMemoryTidy from "./TareMemoryTidy.ts";

const entry = (name: string): TidyEntry => ({
  name,
  kind: "finding",
  trait: null,
  scope: "universal",
  projects: [],
  tools: [],
  text: name,
  uses: 0,
  savedAtMs: 0,
  own: true,
});

it.effect("tidies once a day, across restarts and servers sharing the home", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-tidy-" });
    yield* TestClock.setTime(Date.UTC(2026, 11, 21, 9, 30, 0));
    const context = yield* Layer.build(TareLibrary.layer({ claudeHome: home }));
    let passes = 0;
    let synced = 0;
    const library = TareLibrary.TareLibrary.of({
      ...Context.get(context, TareLibrary.TareLibrary),
      tidy: Effect.sync(() => {
        passes += 1;
        return [{ keep: entry("kept"), drop: entry("dropped") }];
      }),
    });
    const server = () =>
      TareMemoryTidy.make({ syncRepos: Effect.sync(() => void (synced += 1)) }).pipe(
        Effect.provide(Context.add(context, TareLibrary.TareLibrary, library)),
      );

    const first = yield* server();
    yield* first.runDue;
    yield* first.runDue;
    expect([passes, synced]).toEqual([1, 1]);
    // A restart, or the desktop app beside a dev server, finds the day's pass already done.
    const second = yield* server();
    yield* second.runDue;
    yield* TestClock.adjust("23 hours");
    yield* second.runDue;
    expect(passes).toBe(1);
    yield* TestClock.adjust("1 hour");
    yield* second.runDue;
    yield* first.runDue;
    expect([passes, synced]).toEqual([2, 2]);
    expect(yield* fs.exists(`${home}/swarm/tidy.tare3.claim`)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
