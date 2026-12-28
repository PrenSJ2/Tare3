import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { tareTraitQuotes } from "@t3tools/contracts/tare/you";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import { YOU_PROMPT_SIGNATURE } from "@t3tools/tare-library/promptSignatures";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as TareModel from "./TareModel.ts";
import * as YouPass from "./YouPass.ts";

const NOW_MS = Date.UTC(2026, 11, 21, 9, 30, 0);
const SHOP = "Never run the whole suite, only the test file next to the change.";
const API = "never run the whole suite here, it is slow";

const transcript = (cwd: string, typed: ReadonlyArray<string>) =>
  typed.map((content) => JSON.stringify({ type: "user", cwd, message: { content } })).join("\n");

const SHOP_AGAIN = "Just the test beside the change, not the whole suite.";
const REPLY = JSON.stringify({
  traits: [
    {
      kind: "correction",
      text: "Run only the tests next to the change.",
      evidence: [
        { project: "shop", quote: SHOP },
        { project: "api", quote: API },
        { project: "shop", quote: SHOP_AGAIN },
        { project: "api", quote: "Always run everything" },
      ],
    },
  ],
  leads: [],
});

/** A tare home with `sessions` in it, an hour old, and a model that answers `REPLY`. */
const setup = Effect.fn("test.setup")(function* (
  sessions: (work: string) => ReadonlyArray<readonly [string, string, ReadonlyArray<string>]>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-you-pass-" });
  // Not under the system's temp folder: a session that ran there is never read.
  const work = yield* fs.makeTempDirectoryScoped({
    directory: path.join(import.meta.dirname, "../../node_modules"),
    prefix: "you-pass-",
  });
  for (const repository of ["shop", "api"]) {
    yield* fs.makeDirectory(path.join(work, repository, ".git"), { recursive: true });
  }
  for (const [folder, cwd, typed] of sessions(work)) {
    const file = path.join(home, "projects", folder, `${folder.slice(1)}-1.jsonl`);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, transcript(cwd, typed));
    yield* fs.utimes(file, NOW_MS / 1000 - 3600, NOW_MS / 1000 - 3600);
  }
  yield* TestClock.setTime(NOW_MS);
  const asked: string[] = [];
  const library = TareLibrary.layer({ claudeHome: home });
  const context = yield* Layer.build(
    Layer.mergeAll(
      library,
      TareMemory.layer.pipe(Layer.provide(library)),
      TareModel.layer.pipe(
        Layer.provide(
          Layer.merge(
            Layer.succeed(
              TextGeneration.TextGeneration,
              TextGenerationOperations.fromRunner("Test", (request) => {
                asked.push(request.prompt);
                return TextGenerationOperations.decodeJsonReply(request, "Test", REPLY);
              }),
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
    ),
  );
  return { home, work, asked, context };
});

const provided = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    Effect.provideService(
      SecureRandom.SecureRandom,
      SecureRandom.make((size) => new Uint8Array(size).fill(7)),
    ),
  );

describe("YouPass", () => {
  it.effect(
    "files a trait three sessions in two projects show, on its own schedule and claim",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { home, work, asked, context } = yield* setup((work) => [
          ["-shop", `${work}/shop/.claude/worktrees/fix-1`, ["Fix the filter.", `No. ${SHOP}`]],
          ["-api", `${work}/api/src`, ["Fix the 500.", API]],
          // Worktrees since removed: one the app made, one in the folder the app makes them in.
          ["-wt-a", `${work}/trees/feature-a`, ["Fix the cart.", SHOP_AGAIN]],
          ["-wt-b", `${work}/managed/api/feature-b`, ["Fix the 404.", API]],
          // And one nothing remembers, which is no project of its own.
          ["-wt-c", "/no-such-folder/worktrees/feature-c", ["Fix the 401.", API]],
        ]);
        const { service, runDuePass } = yield* YouPass.make({
          claudeHome: home,
          remembered: Effect.succeed({
            worktrees: new Map([[`${work}/trees/feature-a`, `${work}/shop`]]),
            checkouts: new Map(),
            managedRoots: [`${work}/managed`],
          }),
        }).pipe(Effect.provide(context));
        const claimFile = path.join(home, "swarm", "you.tare3.claim");

        // A server that has just started has other work first.
        yield* runDuePass;
        expect(yield* service.status).toMatchObject({ lastRunAt: null, modelAvailable: true });

        // Another server on this home is at it: this one waits its turn.
        yield* TestClock.adjust("5 minutes");
        yield* fs.makeDirectory(path.dirname(claimFile), { recursive: true });
        yield* fs.writeFileString(claimFile, `${process.pid}\n`);
        yield* runDuePass;
        expect(asked).toEqual([]);

        yield* fs.remove(claimFile);
        yield* TestClock.adjust("10 minutes");
        yield* runDuePass;
        expect(asked).toHaveLength(1);
        expect(asked[0]?.startsWith(YOU_PROMPT_SIGNATURE)).toBe(true);
        expect(asked[0]?.match(/^## Project: .*$/gm)?.toSorted()).toEqual([
          "## Project: api",
          "## Project: shop",
        ]);
        expect(yield* service.status).toEqual({
          running: false,
          lastRunAt: NOW_MS / 1000 + 15 * 60,
          sessionsRead: 4,
          proposed: 1,
          error: null,
          modelAvailable: true,
        });
        expect(yield* fs.exists(claimFile)).toBe(false);

        const { proposals } = yield* Effect.service(TareLibrary.TareLibrary).pipe(
          Effect.flatMap((service) => service.listMemory),
          Effect.provide(context),
        );
        expect(proposals).toMatchObject([
          {
            kind: "preference",
            trait: "correction",
            scope: "universal",
            by: "learner",
            text: "Run only the tests next to the change.",
            // One for each session that showed it: enough for tare to keep it unasked.
            sightings: 3,
          },
        ]);
        expect(tareTraitQuotes(proposals[0]?.excerpt)).toEqual([
          { project: "shop", quote: SHOP },
          { project: "api", quote: API },
          { project: "shop", quote: SHOP_AGAIN },
        ]);

        // Nothing new two hours on, so nothing is asked.
        yield* TestClock.adjust("2 hours");
        yield* runDuePass;
        expect(asked).toHaveLength(1);
      }).pipe(provided),
  );

  it.effect("runs no pass when every job is handed to the Python tare", () =>
    Effect.gen(function* () {
      const { home, work, asked, context } = yield* setup((work) => [
        ["-shop", `${work}/shop`, ["Fix the filter.", `No. ${SHOP}`]],
        ["-api", `${work}/api`, ["Fix the 500.", API]],
      ]);
      expect(work).not.toBe(home);
      const { service, runDuePass } = yield* YouPass.make({
        claudeHome: home,
        pythonHooksForced: true,
      }).pipe(Effect.provide(context));
      yield* TestClock.adjust("15 minutes");
      yield* runDuePass;
      yield* service.runNow;
      yield* Effect.yieldNow;
      expect(asked).toEqual([]);
      expect(yield* service.status).toMatchObject({
        running: false,
        lastRunAt: null,
        error: expect.stringContaining("TARE3_PYTHON_HOOKS=1"),
      });
    }).pipe(provided),
  );
});
