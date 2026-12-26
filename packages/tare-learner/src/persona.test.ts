import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import {
  golden,
  PYTHON_NOW_MS,
  readGolden,
  run,
  tempHome,
  walk,
  writeFile,
} from "../test/support.ts";
import { buildPersona, profilePath } from "./persona.ts";
import type { AskRequest } from "./ports.ts";

interface PersonaFixture {
  readonly summary: string;
  readonly ages: Record<string, number>;
}

describe("persona", () => {
  it.effect("the profile and the prompt behind it are the Python tare's", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const fixture = JSON.parse(yield* readGolden("persona", "expected.json")) as PersonaFixture;
        const home = yield* tempHome();
        const repo = path.join(yield* tempHome(), "work", "site.app");
        yield* writeFile(path.join(repo, "AGENTS.md"), yield* readGolden("persona", "AGENTS.md"));
        // Sessions that ran in the repository or under it are its own; the third ran elsewhere.
        for (const [relative, content] of yield* walk(yield* golden("persona", "projects"))) {
          const file = path.join(home, "projects", relative);
          yield* writeFile(file, content.replaceAll("@REPO@", repo));
          const at = PYTHON_NOW_MS / 1000 - (fixture.ages[path.basename(file, ".jsonl")] ?? 0);
          yield* fs.utimes(file, at, at);
        }
        yield* TestClock.setTime(PYTHON_NOW_MS);
        const asked: AskRequest[] = [];
        const ask = (reply: string) => (request: AskRequest) =>
          Effect.sync(() => {
            asked.push(request);
            return reply;
          });

        const file = yield* buildPersona({
          claudeHome: home,
          repo,
          ask: ask(`${fixture.summary}\n`),
          modelAvailable: true,
        });
        expect(file).toBe(yield* profilePath(home, repo));
        expect(path.basename(file)).toBe(`${repo.slice(1).replace(/[/.]/g, "-")}.md`);
        expect(asked).toMatchObject([{ purpose: "persona", cwd: repo }]);
        expect(asked[0]?.prompt).toBe(yield* readGolden("persona", "prompt.txt"));
        expect(yield* fs.readFileString(file)).toBe(yield* readGolden("persona", "profile.md"));

        yield* buildPersona({ claudeHome: home, repo, ask: ask(""), modelAvailable: true });
        expect(yield* fs.readFileString(file)).toBe(
          yield* readGolden("persona", "profile-no-summary.md"),
        );
      }),
    ),
  );
});
