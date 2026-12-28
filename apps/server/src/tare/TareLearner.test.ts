import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { type TextGenerationError } from "@t3tools/contracts/git";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { tareMemoryAttention } from "@t3tools/contracts/tareLibrary";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as TareCapabilities from "@t3tools/tare-capabilities/TareCapabilities";
import * as Learner from "@t3tools/tare-learner/Learner";
import {
  REFLECT_PROMPT_SIGNATURE,
  TAG_PROMPT_SIGNATURE,
} from "@t3tools/tare-library/promptSignatures";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as TareLearner from "./TareLearner.ts";
import * as TareModel from "./TareModel.ts";

/** The moment the learner's fixture home was written at by the Python tare. */
const FIXTURE_NOW_MS = Date.UTC(2026, 11, 21, 9, 30, 0);
const FIXTURE = Path.Path.pipe(
  Effect.map((path) =>
    path.join(import.meta.dirname, "../../../../packages/tare-learner/test/fixtures/golden/pass"),
  ),
);
const FIRST = "11111111-aaaa-4aaa-8aaa-000000000001";
const SECOND = "22222222-bbbb-4bbb-8bbb-000000000002";

const procedure = (name: string, matches: string, steps: ReadonlyArray<string>) => ({
  name,
  description: "Ship an iOS release to TestFlight and the App Store listing",
  steps,
  matches,
});
const RELEASE = ["bump the version", "build the archive", "upload to TestFlight", "submit it"];

/** What the model says of each fixture session, in the shape the structured call asks for. */
const REPLIES: Record<string, unknown> = {
  [FIRST]: {
    feedback: [
      {
        name: "deploy-with-sst",
        description: "deploys go through SST",
        rule: "Deploy with SST, never the AWS console.",
        why: "the console drifts",
        how: "any deploy in shop",
        scope: "project",
        kind: "correction",
        quote: "no, always deploy with SST",
      },
      {
        name: "ask-before-main",
        description: "",
        rule: "Never push to main without asking.",
        why: "shared repos",
        how: "",
        scope: "everywhere",
        kind: "correction",
        quote: "",
      },
    ],
    findings: [
      {
        name: "sst-needs-node-20",
        claim: "SST v3 fails silently on Node 18.",
        why: "the deploy exits 0",
        apply: "check node -v first",
        scope: "tool",
        tools: ["sst"],
        tags: ["node"],
      },
    ],
    procedures: [procedure("ios-release", "", RELEASE)],
  },
  [SECOND]: {
    feedback: [
      {
        name: "deploy-to-prod",
        description: "",
        rule: "No: deploy websites straight to production, staging stage is gone; SST deploy targets prod now",
        why: "",
        how: "",
        scope: "project",
        kind: "correction",
        quote: "",
      },
    ],
    findings: [],
    procedures: [procedure("release-the-app", "ios-release", RELEASE)],
  },
};

const fixtureHome = Effect.fn("test.fixtureHome")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const fixture = yield* FIXTURE;
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "tare-learner-" }));
  yield* fs.copy(path.join(fixture, "before"), home, { overwrite: true });
  const sessions = path.join(home, "projects", "-Users-x-shop");
  for (const name of yield* fs.readDirectory(sessions)) {
    if (!name.endsWith(".jsonl")) continue;
    // The fifth session is still being written for as long as the test runs.
    const age = name.startsWith(FIRST) ? 3600 : name.startsWith("5") ? -86_400 : 7200;
    const at = FIXTURE_NOW_MS / 1000 - age;
    yield* fs.utimes(path.join(sessions, name), at, at);
  }
  return home;
});

/** The learner over `home`, with a model that answers each prompt with `reply`'s text. */
const learnerOver = (
  home: string,
  reply: (prompt: string) => Effect.Effect<string, TextGenerationError>,
  options: Partial<TareLearner.TareLearnerOptions> = {},
) => {
  const library = TareLibrary.layer({ claudeHome: home });
  const services = Layer.mergeAll(
    library,
    TareMemory.layer.pipe(Layer.provide(library)),
    TareCapabilities.layer({ claudeHome: home }),
    Learner.layer({ claudeHome: home }),
    TareModel.layer.pipe(
      Layer.provide(
        Layer.merge(
          Layer.succeed(
            TextGeneration.TextGeneration,
            TextGenerationOperations.fromRunner("Test", (request) =>
              reply(request.prompt).pipe(
                Effect.flatMap((text) =>
                  TextGenerationOperations.decodeJsonReply(request, "Test", text),
                ),
              ),
            ),
          ),
          ServerSettings.layerTest({
            textGenerationModelSelection: {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              model: "writer-model",
            },
          }),
        ),
      ),
    ),
  );
  return Effect.gen(function* () {
    const context = yield* Layer.build(services);
    const learner = yield* TareLearner.make({
      claudeHome: home,
      pythonTimerFiles: [],
      pythonHooksForced: false,
      ...options,
    }).pipe(Effect.provide(context));
    return { learner, context };
  });
};

const answerFixture = (asked: string[]) => (prompt: string) =>
  Effect.sync(() => {
    asked.push(prompt);
    if (prompt.startsWith(TAG_PROMPT_SIGNATURE)) {
      return JSON.stringify({ purpose_line: "ships", when_to_use: "a release", tags: ["release"] });
    }
    // The first session's digest opens with the correction only it holds.
    const session = prompt.includes("staging stage is gone") ? SECOND : FIRST;
    return JSON.stringify(REPLIES[session]);
  });

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    NodeServices.NodeServices | Digest.Digest | SecureRandom.SecureRandom | Scope.Scope
  >,
) => {
  let next = 0x21;
  return effect.pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    Effect.provideService(
      SecureRandom.SecureRandom,
      SecureRandom.make((size) => new Uint8Array(size).fill(next++)),
    ),
  );
};

describe("TareLearner", () => {
  it.effect("learns from quiet sessions on its schedule, once", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fixtureHome();
        yield* TestClock.setTime(FIXTURE_NOW_MS);
        const asked: string[] = [];
        const { learner, context } = yield* learnerOver(home, answerFixture(asked));
        const proposals = Effect.service(TareLibrary.TareLibraryStore).pipe(
          Effect.flatMap((store) => store.allProposals),
          Effect.provide(context),
        );

        // A server that has just started learns nothing yet.
        yield* learner.runDuePass;
        expect(asked).toEqual([]);
        expect((yield* learner.status).lastPass).toBeNull();

        yield* TestClock.adjust("5 minutes");
        yield* learner.runDuePass;
        const status = yield* learner.status;
        expect(status.lastPass).toMatchObject({
          ok: true,
          reflected: 2,
          lessons: 1,
          // One session's feedback and a procedure two sessions walked through are counted,
          // and saved only when a third session shows them.
          memories: [],
          drafts: [],
          disputed: ["deploy-with-sst"],
          errors: [],
        });
        expect(status).toMatchObject({ running: false, standingDown: null });
        expect(yield* fs.exists(path.join(home, "swarm", "learn.tare3.claim"))).toBe(false);
        expect(
          (yield* proposals).map((p) => [p.kind, p.by, p.status, p.text.slice(0, 33)]),
        ).toEqual([
          ["finding", "learner", "pending", "SST v3 fails silently on Node 18."],
          ["contest", "learner", "pending", "After it was injected, the develo"],
        ]);
        // Needs you counts its memory rows from this list. The contest waits there; the finding,
        // raised by one session, is listed and asks nothing yet.
        const waiting = yield* Effect.service(TareLibrary.TareLibrary).pipe(
          Effect.flatMap((library) => library.listMemory),
          Effect.provide(context),
        );
        expect(waiting.proposals.map((p) => [p.kind, p.sightings])).toEqual([
          ["finding", 1],
          ["contest", 1],
        ]);
        expect(tareMemoryAttention(waiting).proposals).toBe(1);
        expect(
          yield* fs.exists(path.join(home, "projects/-Users-x-shop/memory/deploy-with-sst.md")),
        ).toBe(false);
        expect((yield* learner.outcomes).outcomes).toMatchObject([
          { name: "deploy-with-sst", used: 1, disputed: 1 },
          { name: "use-uv", used: 1, held: 1 },
        ]);
        const reflected = asked.filter((prompt) => prompt.startsWith(REFLECT_PROMPT_SIGNATURE));
        expect(reflected).toHaveLength(2);

        // Two hours on, nothing has changed size, so nothing is asked or filed again.
        yield* TestClock.adjust("2 hours");
        yield* learner.runDuePass;
        expect((yield* learner.status).lastPass).toMatchObject({ reflected: 0, drafts: [] });
        expect(asked.filter((prompt) => prompt.startsWith(REFLECT_PROMPT_SIGNATURE))).toEqual(
          reflected,
        );
        expect(yield* proposals).toHaveLength(2);

        // The developer's own call on a lesson is immediate, however few sessions said it.
        expect((yield* learner.lessons("proposed")).lessons).toMatchObject([
          { number: 1, rule: "Never push to main without asking.", sightings: 1 },
        ]);
        yield* learner.settleLesson(1, true);
        expect(yield* fs.readFileString(path.join(home, "CLAUDE.md"))).toContain(
          "Never push to main without asking.",
        );
        expect((yield* learner.drafts).drafts).toEqual([]);
        expect(yield* learner.draft("../escape").pipe(Effect.flip)).toMatchObject({
          _tag: "TareLibraryError",
          reason: "invalid",
        });
      }),
    ),
  );

  it.effect("refuses a second pass while one runs, and any pass beside the Python timer", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fixtureHome();
        yield* TestClock.setTime(FIXTURE_NOW_MS);
        const reached = yield* Deferred.make<void>();
        const { learner } = yield* learnerOver(home, () =>
          Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never)),
        );

        expect(yield* learner.runNow).toMatchObject({ running: true, nextPassAt: null });
        yield* Deferred.await(reached);
        expect(yield* learner.runNow.pipe(Effect.flip)).toMatchObject({ reason: "conflict" });
        expect((yield* learner.status).running).toBe(true);

        // Another server on the same home leaves the pass to the one running it.
        const asked: string[] = [];
        const other = yield* learnerOver(home, answerFixture(asked));
        yield* TestClock.adjust("5 minutes");
        yield* other.learner.runDuePass;
        expect(yield* other.learner.runNow.pipe(Effect.flip)).toMatchObject({ reason: "conflict" });
        expect(asked).toEqual([]);

        const timer = path.join(home, "com.tare.learn.plist");
        yield* fs.writeFileString(timer, "");
        const beside = yield* learnerOver(home, answerFixture(asked), {
          pythonTimerFiles: [timer],
        });
        yield* TestClock.adjust("3 hours");
        yield* beside.learner.runDuePass;
        expect(yield* beside.learner.runNow.pipe(Effect.flip)).toMatchObject({
          reason: "conflict",
        });
        expect(yield* beside.learner.status).toMatchObject({
          standingDown: "python-timer",
          nextPassAt: null,
        });
        expect(asked).toEqual([]);
      }),
    ),
  );
});
