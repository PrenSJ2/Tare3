import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as Injection from "./injection.ts";
import { CARRY_ON_OPENING } from "./promptSignatures.ts";
import * as TareLibrary from "./TareLibrary.ts";
import * as TareMemory from "./TareMemory.ts";
import { memoryAt, pythonHome, run, shopRepository } from "./testing.ts";

/** The Python's block ends by naming its own command; this one names the tool a session has. */
const body = (block: string) => block.split("\n").slice(0, -1).join("\n");

/** The scenario's home: the entries generate.py added to it, and the injector over them. */
const injecting = Effect.fn("test.injecting")(function* (scenario: string) {
  const python = yield* pythonHome;
  const { fs, path, home, expected } = python;
  for (const [file, text] of Object.entries(expected.scenarios[scenario]!.files)) {
    if (text !== null && file.startsWith("brain/")) {
      yield* fs.writeFileString(path.join(home, file), text);
    }
  }
  const repository = yield* shopRepository(python.dir, expected.repo);
  const memory = yield* memoryAt(home);
  const injection = yield* Injection.make().pipe(
    Effect.provideService(TareMemory.TareMemory, memory),
    Effect.provide(TareLibrary.layer({ claudeHome: home })),
  );
  const applicable = Effect.fn("test.applicable")(function* (
    wanted: NonNullable<(typeof expected.scenarios)[string]["applies"]>[number],
  ) {
    return yield* Injection.applicable({
      prompt: wanted.prompt,
      projects: wanted.project === null ? [] : [wanted.project],
      entries: yield* memory.entries,
      today: "2026-12-21",
      limit: wanted.limit,
      staleNote: (entry) =>
        memory.staleNote({ ...entry, root: wanted.cwd ? repository.root : null }),
    });
  });
  return { ...python, repository, memory, injection, applicable };
});

describe("tare's prompt-time injection", () => {
  it.effect("matches a term only where the Python does", () =>
    run(
      Effect.gen(function* () {
        const { expected } = yield* pythonHome;
        for (const wanted of expected.scenarios.injection!.matching!) {
          expect(Injection.hits(wanted.terms, wanted.prompt), wanted.prompt).toEqual(wanted.hits);
        }
      }),
    ),
  );

  it.effect("picks, words and logs what the Python hook does, and pins at first use", () =>
    run(
      Effect.gen(function* () {
        const { expected, repository, injection, applicable, expectSameAsPython } =
          yield* injecting("injection");
        const python = expected.scenarios.injection!;
        for (const wanted of python.applies!) {
          const applied = yield* applicable(wanted);
          expect(
            applied.map(({ name, kind, text, reason }) => ({ name, kind, text, reason })),
            wanted.prompt,
          ).toEqual(wanted.applied);
          expect(body(Injection.render(applied))).toBe(body(wanted.block));
        }

        const hook = (prompt: string) =>
          injection.forPrompt({ prompt, cwd: repository.root, sessionId: "sess-hook" });
        const told = yield* hook(`raise the cache cap ${"now ".repeat(60)}`);
        expect(body(told?.block ?? "")).toBe(body(python.hook![0]!));
        expect(told?.block.split("\n").at(-1)).toContain("tare_propose_memory");
        // Nothing matched, a prompt that already carries the block, and tare's own question.
        expect(yield* hook("nothing saved is about this")).toBeNull();
        expect(yield* hook(`${Injection.MARKER}: pip install`)).toBeNull();
        expect(
          yield* hook(
            "  You are tagging a single Claude Code capability for a local search index. pip install",
          ),
        ).toBeNull();
        expect(yield* hook(`${CARRY_ON_OPENING}\n\npip install the rest\n`)).toBeNull();
        // The log holds the one injection, and the pins what the matched entries rest on.
        yield* expectSameAsPython("injection");
      }),
    ),
  );

  it.effect("puts the doubt first once an entry's files have moved", () =>
    run(
      Effect.gen(function* () {
        const { expected, repository, memory, applicable } = yield* injecting("stale-moved");
        yield* memory.stale({ root: repository.root });
        yield* repository.commit(1);
        for (const wanted of expected.scenarios["stale-moved"]!.applies!) {
          const applied = yield* applicable(wanted);
          expect(applied.map(({ name, text }) => ({ name, text }))).toEqual(
            wanted.applied.map(({ name, text }) => ({ name, text })),
          );
        }
      }),
    ),
  );

  it.effect("tells a worktree what was saved for its repository, and reads nothing twice", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, dir, home, repository } = yield* injecting("injection");
        const worktree = path.join(dir, "wt-1234");
        yield* repository.git("worktree", "add", "-q", worktree);
        // The brain's own files; the pins a matched project entry is checked against are not.
        let reads = 0;
        const counting = FileSystem.make({
          ...fs,
          readFile: (file) =>
            Effect.suspend(() => {
              if (file.startsWith(path.join(home, "brain"))) reads += 1;
              return fs.readFile(file);
            }),
        });
        const injection = yield* Effect.gen(function* () {
          return yield* Injection.make().pipe(
            Effect.provideService(TareMemory.TareMemory, yield* memoryAt(home)),
          );
        }).pipe(
          Effect.provide(TareLibrary.layer({ claudeHome: home })),
          Effect.provideService(FileSystem.FileSystem, counting),
        );
        const ask = injection.forPrompt({
          prompt: "raise the cache cap",
          cwd: worktree,
          sessionId: "t3:thread-1",
        });
        const first = yield* ask;
        // The Python tries the folder's own name, `wt-1234`, and finds nothing saved for it.
        expect(first?.block).toContain(
          '- preference `keep-the-cache-cap-in-one-place` -- applies because the prompt mentions "cache cap", in project shop',
        );
        const afterFirst = reads;
        expect(afterFirst).toBeGreaterThan(0);
        expect((yield* ask)?.block).toBe(first?.block);
        expect(reads).toBe(afterFirst);
      }),
    ),
  );
});

describe("tare's attention line", () => {
  it("says what waits, and nothing when nothing does", () => {
    expect(Injection.attentionLine({ proposals: 0, stale: 0, due: 0 })).toBe("");
    expect(Injection.attentionLine({ proposals: 2, stale: 1, due: 3 })).toBe(
      "tare memory: 2 memory proposal(s) wait for the developer · 1 saved fact(s) for this repo may be out of date; 3 due for review (the developer settles these in the Library, under Memory)",
    );
  });
});
