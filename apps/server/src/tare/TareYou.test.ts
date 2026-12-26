import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as TareYou from "./TareYou.ts";
import * as YouPass from "./YouPass.ts";

const persona = (name: string) =>
  `# How ${name} is worked on -- autonomy profile\n\nBuilt 2026-12-24 from 30 of your replies in 2 session(s) here.\n`;

describe("TareYou", () => {
  it.effect(
    "composes the profile from kept traits and lists the repositories that override it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-you-" });
        const prefs = path.join(home, "brain", "preferences");
        const personas = path.join(home, "swarm", "personas");
        yield* fs.makeDirectory(prefs, { recursive: true });
        yield* fs.makeDirectory(personas, { recursive: true });
        yield* fs.writeFileString(
          path.join(prefs, "ask-before-pushing.md"),
          "---\nname: ask-before-pushing\ntype: preference\nscope: universal\napplies_when: []\nlearned: 2026-12\nsuperseded_by: null\ntrait: decision\n---\n\nAsk before pushing.\n",
        );
        yield* fs.writeFileString(
          path.join(prefs, "use-uv.md"),
          "---\nname: use-uv\ntype: preference\nscope: universal\napplies_when: [python]\nlearned: 2026-12\nsuperseded_by: null\n---\n\nUse uv.\n",
        );
        yield* fs.writeFileString(path.join(personas, "Users-me-code-shop.md"), persona("shop"));
        yield* fs.writeFileString(path.join(personas, "Users-me-code-notes.md"), "My own rules.\n");
        yield* fs.writeFileString(
          path.join(personas, "private-var-folders-4k-T-pytest-of-me-pytest-7-test0-shop.md"),
          persona("shop"),
        );

        const you = yield* TareYou.make({ claudeHome: home }).pipe(
          Effect.provide(
            Layer.merge(TareLibrary.layer({ claudeHome: home }), YouPass.layerNeverRun),
          ),
        );
        const text = "How they decide, and what is theirs to decide:\n- Ask before pushing.";
        expect(yield* you.profile).toEqual({
          text,
          chars: text.length,
          budget: 2000,
          shown: 1,
          omitted: 0,
          projects: [
            { name: "shop", builtOn: "2026-12-24", replies: 30 },
            { name: "Users-me-code-notes", builtOn: null, replies: null },
          ],
        });
        expect(yield* you.learnNow).toMatchObject({ running: false, lastRunAt: null });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
