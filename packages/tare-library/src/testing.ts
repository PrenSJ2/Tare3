/**
 * What the tests of tare's memory share: the home and the repository `test/fixtures/generate.py`
 * built with the Python tare, rebuilt in a temp folder at the Python's own moment.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect } from "@effect/vitest";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as TareLibrary from "./TareLibrary.ts";
import * as TareMemory from "./TareMemory.ts";

// test/fixtures/memory was written by the Python tare (generate.py) at this moment.
const PYTHON_NOW_MS = 1797845400250;

interface Commit {
  readonly message: string;
  readonly files: Readonly<Record<string, string | null>>;
}
export interface LintRef {
  readonly store: string;
  readonly project: string;
  readonly ref: string;
  readonly text: string;
}
interface AppliesCase {
  readonly prompt: string;
  readonly project: string | null;
  /** Whether the Python was told where it ran: only then does it look for moved files. */
  readonly cwd: boolean;
  readonly limit: number;
  readonly applied: ReadonlyArray<{ name: string; kind: string; text: string; reason: string }>;
  readonly block: string;
}
export interface Expected {
  readonly repo: {
    readonly name: string;
    readonly env: Readonly<Record<string, string>>;
    readonly commits: ReadonlyArray<Commit>;
  };
  readonly lint: {
    readonly claude_md: string;
    readonly projects: Readonly<
      Record<
        string,
        { readonly "CLAUDE.md": string; readonly memory: Readonly<Record<string, string>> }
      >
    >;
    readonly missing: Readonly<Record<string, Readonly<Record<string, string>>>>;
  };
  readonly scenarios: Readonly<
    Record<
      string,
      {
        readonly files: Readonly<Record<string, string | null>>;
        readonly stale?: ReadonlyArray<{ name: string; changed: string[] }>;
        readonly notes?: Readonly<Record<string, string>>;
        readonly attention?: { proposals: number; stale: number; due: number };
        readonly review?: ReadonlyArray<{ name: string; review: string }>;
        readonly recall?: ReadonlyArray<{
          query: string;
          project: string | null;
          results: ReadonlyArray<{ name: string; in_scope: boolean; score: number }>;
        }>;
        readonly report?: {
          repeats: LintRef[][];
          twice: LintRef[][];
          conflicts: LintRef[][];
        };
        readonly filed?: string[];
        readonly again?: string[];
        readonly journal?: string;
        readonly matching?: ReadonlyArray<{ terms: string[]; prompt: string; hits: string[] }>;
        readonly applies?: ReadonlyArray<AppliesCase>;
        readonly hook?: ReadonlyArray<string>;
      }
    >
  >;
}

export const walk = Effect.fn("test.walk")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const out = new Map<string, string>();
  for (const relative of yield* fs.readDirectory(root, { recursive: true })) {
    const full = path.join(root, relative);
    if ((yield* fs.stat(full)).type === "File") out.set(relative, yield* fs.readFileString(full));
  }
  return out;
});

/** A temp folder holding the Python's starting `~/.claude`, with the clock at its moment. */
export const pythonHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const fixtures = path.join(import.meta.dirname, "..", "test", "fixtures", "memory");
  const dir = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "tare-memory-" }));
  const home = path.join(dir, "home");
  yield* fs.copy(path.join(fixtures, "before"), home);
  const before = yield* walk(home);
  for (const relative of before.keys()) {
    yield* fs.utimes(path.join(home, relative), PYTHON_NOW_MS / 1000, PYTHON_NOW_MS / 1000);
  }
  yield* TestClock.setTime(PYTHON_NOW_MS);
  const expected = (yield* fs
    .readFileString(path.join(fixtures, "expected.json"))
    .pipe(Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))))) as Expected;

  /** The files the Python left after the same scenario, byte for byte, and nothing more. */
  const expectSameAsPython = Effect.fn("test.expectSameAsPython")(function* (scenario: string) {
    const want = new Map(before);
    for (const [file, text] of Object.entries(expected.scenarios[scenario]!.files)) {
      if (text === null) want.delete(file);
      else want.set(file, text);
    }
    const actual = yield* walk(home);
    expect([...actual.keys()].toSorted()).toEqual([...want.keys()].toSorted());
    for (const [file, text] of want) expect(actual.get(file), file).toBe(text);
  });

  return { fs, path, dir, home, expected, expectSameAsPython };
});

/** `uuid4` from sixteen equal bytes, counting up: the ids generate.py gave the Python. */
const idsFrom = (first: number) => {
  let next = first;
  return SecureRandom.make((size) => new Uint8Array(size).fill(next++));
};

export const memoryAt = (home: string, firstId = 0x21) =>
  TareMemory.make().pipe(
    Effect.provide(TareLibrary.layer({ claudeHome: home })),
    Effect.provideService(SecureRandom.SecureRandom, idsFrom(firstId)),
    Effect.provide(Digest.layerWebCrypto),
  );

export const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
  >,
) => effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** The repository generate.py built, commit for commit, so HEAD and every blob are the same. */
export const shopRepository = Effect.fn("test.shopRepository")(function* (
  dir: string,
  repo: Expected["repo"],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = path.join(dir, repo.name);
  yield* fs.makeDirectory(root);
  const git = (...args: ReadonlyArray<string>) =>
    spawner
      .exitCode(
        ChildProcess.make("git", ["-C", root, "-c", "commit.gpgsign=false", ...args], {
          env: repo.env,
          extendEnv: true,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        }),
      )
      .pipe(Effect.map((code) => expect(Number(code), `git ${args[0]}`).toBe(0)));
  const commit = Effect.fn("test.commit")(function* (index: number) {
    const step = repo.commits[index]!;
    for (const [relative, text] of Object.entries(step.files)) {
      const file = path.join(root, relative);
      if (text === null) {
        yield* fs.remove(file);
      } else {
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, text);
      }
    }
    yield* git("add", "-A");
    yield* git("commit", "-q", "-m", step.message);
  });
  yield* git("init", "-q");
  yield* commit(0);
  return { root, commit, git };
});
