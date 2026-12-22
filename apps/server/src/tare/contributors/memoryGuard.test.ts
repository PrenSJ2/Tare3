import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as TareHome from "../../../testkit/TareHome.ts";
import * as MemoryGuard from "./memoryGuard.ts";

describe("memoryGuard", () => {
  it.effect("refuses a session writing tare's memory or deciding for the developer", () =>
    Effect.gen(function* () {
      const tare = yield* TareHome.make();
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const brain = path.join(tare.home, "brain");
      const saved = path.join(brain, "preferences", "use-pnpm.md");
      const work = path.join(tare.root, "work");
      yield* fs.makeDirectory(work);
      yield* fs.symlink(brain, path.join(work, "notes"));
      const ask = (tool: string, input: unknown) =>
        tare.threads.preToolUse({ thread: { tags: [] }, threadId: "t", tool, input, cwd: work });

      const refused: ReadonlyArray<readonly [string, unknown]> = [
        ["Write", { file_path: saved, content: "x" }],
        ["Edit", { file_path: path.join(brain, "proposals.jsonl") }],
        ["NotebookEdit", { notebook_path: path.join(brain, "findings", "a.ipynb") }],
        // The brain by another name: through a link, and relative to where the session works.
        ["MultiEdit", { file_path: path.join(work, "notes", "findings", "a.md") }],
        ["Write", { file_path: "notes/preferences/b.md" }],
        ["Bash", { command: `echo "use npm" >> ${saved}` }],
        ["Bash", { command: `rm ${saved}` }],
        ["Bash", { command: `sed -E -i s/pnpm/npm/ ${saved}` }],
        ["Bash", { command: "cat /tmp/x > ~/.claude/brain/preferences/c.md" }],
        ["Bash", { command: "tare proposals accept 01aaaaaa" }],
        ["Bash", { command: "cd /tmp && tare  proposals revise 01aaaaaa 'better'" }],
        ["Bash", { command: "tare confirm use-pnpm" }],
        ["Bash", { command: "tare archive use-pnpm gone" }],
        ["Bash", { command: "tare forget use-pnpm" }],
      ];
      for (const [tool, input] of refused) {
        expect(yield* ask(tool, input), JSON.stringify(input)).toEqual({ deny: MemoryGuard.WHY });
      }

      const allowed: ReadonlyArray<readonly [string, unknown]> = [
        ["Read", { file_path: saved }],
        ["Write", { file_path: path.join(work, "brain", "notes.md") }],
        ["Write", {}],
        ["Bash", { command: `cat ${saved} > /tmp/copy.md` }],
        ["Bash", { command: `ls ${brain} 2>&1 | tail` }],
        ["Bash", { command: `grep -r pnpm ${brain}` }],
        ["Bash", { command: "tare proposals" }],
        ["Bash", { command: 'tare propose "the cap is 5000" --evidence "ROWS = 5000"' }],
        ["Bash", { command: "rm -rf node_modules" }],
        ["Bash", "not an object"],
      ];
      for (const [tool, input] of allowed) {
        expect(yield* ask(tool, input), JSON.stringify(input)).toBeNull();
      }

      // The Python guard has every Claude tool call first while its hook is registered.
      yield* tare.registerPythonHooks;
      expect(yield* ask("Write", { file_path: saved })).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
