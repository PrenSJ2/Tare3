import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import { golden } from "../test/golden.ts";
import * as DecisionLog from "./decisionLog.ts";

describe("the decision log", () => {
  it.effect("appends the Python's lines and reads them back, noise skipped", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-supervisor-" });
      const file = path.join(home, "swarm", "supervisor.jsonl");
      const { entries, start, text, with_noise, recent } = golden.log;
      expect(yield* DecisionLog.recent(home, 10)).toEqual([]);

      for (const [index, entry] of entries.entries()) {
        yield* TestClock.setTime(Date.parse(start) + index * 60_000);
        yield* DecisionLog.append(home, entry);
      }
      expect(yield* fs.readFileString(file)).toBe(text);

      yield* fs.writeFileString(file, with_noise);
      for (const { limit, repo, entries: expected } of recent) {
        expect(yield* DecisionLog.recent(home, limit, repo), `${limit} ${repo}`).toEqual(expected);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
