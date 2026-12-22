import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { asInstruction } from "@t3tools/tare-supervisor/screen";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as TareHome from "../../../testkit/TareHome.ts";

const CLAUDE_SESSION = "11111111-2222-3333-4444-555555555555";
const thread = { tags: [], projectId: "project-1" };

const scene = Effect.gen(function* () {
  const tare = yield* TareHome.make();
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const acme = path.join(tare.root, "acme");
  yield* fs.makeDirectory(acme);
  yield* tare.savePreference({
    name: "websites-use-sst",
    when: ["website", "landing page"],
    body: "Websites are built with SST and deployed to AWS.",
  });
  yield* tare.savePreference({
    name: "acme-releases-on-tuesdays",
    when: ["release"],
    body: "Acme releases go out on Tuesdays.",
    projects: ["acme"],
  });
  const turn = (
    prompt: string,
    options: { readonly driver?: string; readonly threadId?: string; readonly cwd?: null } = {},
  ) =>
    tare.threads
      .turnContext({
        thread,
        threadId: options.threadId ?? "thread-1",
        driver: options.driver ?? "codex",
        nativeThreadId: CLAUDE_SESSION,
        cwd: options.cwd === null ? null : acme,
        prompt,
      })
      .pipe(Effect.map((entries) => entries.filter((entry) => entry.key === "tare_memory")));
  const logged = tare.injections.pipe(
    Effect.map((log) =>
      log
        .split("\n")
        .filter(Boolean)
        .map((line): unknown => JSON.parse(line)),
    ),
  );
  return { ...tare, turn, logged };
});

describe("memoryContext", () => {
  it.effect("puts a saved choice ahead of the message that names it, and logs it", () =>
    Effect.gen(function* () {
      const { turn, logged } = yield* scene;
      const told = yield* turn("build a website for the bakery");
      expect(told).toHaveLength(1);
      expect(told[0]?.text).toContain(
        '- preference `websites-use-sst` -- applies because the prompt mentions "website"\n' +
          "  Websites are built with SST and deployed to AWS.",
      );
      // The same block again: the adapters skip an entry whose key and text they already sent.
      expect(yield* turn("and a second website", { driver: "claudeAgent" })).toEqual(told);
      expect(yield* logged).toMatchObject([
        { session_id: "t3:thread-1", prompt: "build a website for the bakery" },
        { session_id: CLAUDE_SESSION, names: ["websites-use-sst"] },
      ]);

      // No term named, and the supervisor speaking for the developer: nothing, and no record.
      expect(yield* turn("fix the typo in the readme")).toEqual([]);
      expect(
        yield* turn(asInstruction({ action: "reprompt", message: "build the website", why: "" })),
      ).toEqual([]);
      expect(yield* logged).toHaveLength(2);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a project's choices to its own folder, a steer included", () =>
    Effect.gen(function* () {
      const { turn } = yield* scene;
      // A steer of a conversation in its project's own folder is not told the folder.
      expect(yield* turn("cut the release", { threadId: "elsewhere", cwd: null })).toEqual([]);
      const told = yield* turn("cut the release");
      expect(told[0]?.text).toContain("`acme-releases-on-tuesdays`");
      expect(told[0]?.text).toContain('the prompt mentions "release", in project acme');
      expect(yield* turn("cut the release", { cwd: null })).toEqual(told);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("still tells a Claude conversation while the Python hook is registered", () =>
    Effect.gen(function* () {
      const { turn, threads, registerPythonHooks } = yield* scene;
      yield* registerPythonHooks;
      // The supervisor is native too, so every Claude process carries SWARM_SUPERVISOR and the
      // Python `prompt-hook` there does nothing: the block is Tare3's to send or nobody's.
      const additions = yield* threads.forQuery({
        thread,
        cwd: null,
        nativeThreadId: CLAUDE_SESSION,
      });
      expect(additions.environment.SWARM_SUPERVISOR).toBe("1");
      expect(yield* turn("build a website", { driver: "claudeAgent" })).toHaveLength(1);
      expect(yield* turn("build a website")).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
