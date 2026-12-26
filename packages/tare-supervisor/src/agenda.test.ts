import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import { golden } from "../test/golden.ts";
import * as Agenda from "./agenda.ts";

describe("the agenda", () => {
  it.effect("adds and marks items in strategy.json byte for byte as the Python does", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-supervisor-" });
      const file = path.join(home, "swarm", "strategy.json");
      const { repo, before, ops } = golden.agenda;
      yield* fs.makeDirectory(path.dirname(file));
      yield* fs.writeFileString(file, before);
      const agenda = yield* Agenda.make({ claudeHome: home });

      for (const [index, op] of ops.entries()) {
        yield* TestClock.setTime(Date.parse(op.at));
        const touched =
          op.kind === "add"
            ? yield* agenda.add(repo, op.tasks ?? [], op)
            : yield* agenda.mark(repo, op.ref ?? "", op.status ?? "open", op.session);
        expect(
          [touched].flat().map((item) => item?.id ?? null),
          `op ${index}`,
        ).toEqual([op.result].flat().map((item) => item?.id ?? null));
        expect(yield* fs.readFileString(file), `op ${index}`).toBe(op.file);
        expect(Agenda.renderAgenda(yield* agenda.items(repo)), `op ${index}`).toBe(op.rendered);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
