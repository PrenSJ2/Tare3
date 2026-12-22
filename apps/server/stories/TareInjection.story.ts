import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as TareThreads from "../src/tare/TareThreads.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";
import * as TareHome from "../testkit/TareHome.ts";

describe("Spec: tare's memory in a turn", () => {
  const story = Story.make({ name: "tare-injection" });

  it.effect("a turn that names a saved term carries the choice ahead of the message", () =>
    Effect.gen(function* () {
      const tare = yield* TareHome.make();
      yield* tare.savePreference({
        name: "websites-use-sst",
        when: ["website"],
        body: "Websites are built with SST and deployed to AWS.",
      });
      const t1 = Thread.ref("website");
      const turn = (prompt: string, appContext: ReadonlyArray<string>) => [
        Story.when(Thread.send(t1, prompt)),
        Story.call(Provider.startTurn, { threadId: t1, text: prompt, appContext }),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(t1)),
        Story.emit(Provider.turnCompleted(t1)),
      ];
      yield* story(
        Story.when(Thread.create(t1)),
        turn("build a website for the bakery", ["tare_memory"]),
        // Nothing saved is about this one: nothing rides along, and nothing is recorded.
        turn("fix the typo in the readme", []),
        turn("now a second website", ["tare_memory"]),
        Story.runs(t1, ["completed", "completed", "completed"]),
      ).pipe(Effect.provideService(TareThreads.TareThreads, tare.threads));

      const logged = (yield* tare.injections).split("\n").filter(Boolean);
      assert.lengthOf(logged, 2);
      assert.include(logged[0], '"names": ["websites-use-sst"]');
      assert.match(logged[0] ?? "", /"session_id": "t3:[^"]+"/);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
