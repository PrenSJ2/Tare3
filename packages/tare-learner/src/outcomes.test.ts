import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import { PYTHON_NOW_MS, run, tempHome, writeFile } from "../test/support.ts";
import { observe, readOutcomes } from "./outcomes.ts";

describe("outcomes", () => {
  it.effect(
    "a dispute counts only once its contest reached the developer, and a session once",
    () =>
      run(
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const home = yield* tempHome();
          yield* TestClock.setTime(PYTHON_NOW_MS);
          yield* writeFile(
            path.join(home, "tare", "injections.jsonl"),
            `${JSON.stringify({ session_id: "s1", names: ["deploy-with-sst"] })}\n`,
          );
          const input = {
            claudeHome: home,
            sessionId: "s1",
            corrections: [
              { rule: "No: deploy websites straight to production, staging stage is gone" },
            ],
            known: Effect.succeed({
              entries: [
                {
                  kind: "preference" as const,
                  name: "deploy-with-sst",
                  body: "Deploy websites with SST to the staging stage first.",
                  superseded: false,
                },
              ],
              pending: [],
              rejected: [],
              sources: [],
            }),
            propose: () => Effect.succeed(Option.none<string>()),
            root: null,
          };

          expect(yield* observe(input)).toEqual({ held: [], disputed: ["deploy-with-sst"] });
          expect(yield* observe(input)).toEqual({ held: [], disputed: [] });
          expect(yield* readOutcomes(home)).toMatchObject([
            { name: "deploy-with-sst", used: 1, held: 0, disputed: 0, lastDisputed: "" },
          ]);
        }),
      ),
  );
});
