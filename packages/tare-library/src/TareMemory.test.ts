import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Scope from "effect/Scope";
import { TestClock } from "effect/testing";

import * as Receipts from "./receipts.ts";
import * as TareLibrary from "./TareLibrary.ts";
import * as TareMemory from "./TareMemory.ts";

// test/fixtures/memory was written by the Python tare (generate.py) at this moment.
const PYTHON_NOW_MS = 1797845400250;
const CACHE = "the-cache-in-src-cache-py-holds-4-000-rows";

interface Commit {
  readonly message: string;
  readonly files: Readonly<Record<string, string | null>>;
}
interface LintRef {
  readonly store: string;
  readonly project: string;
  readonly ref: string;
  readonly text: string;
}
interface Expected {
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
      }
    >
  >;
}

const walk = Effect.fn("test.walk")(function* (root: string) {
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
const pythonHome = Effect.gen(function* () {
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
  const expected = JSON.parse(
    yield* fs.readFileString(path.join(fixtures, "expected.json")),
  ) as Expected;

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

const memoryAt = (home: string, firstId = 0x21) =>
  TareMemory.make().pipe(
    Effect.provide(TareLibrary.layer({ claudeHome: home })),
    Effect.provideService(SecureRandom.SecureRandom, idsFrom(firstId)),
    Effect.provide(Digest.layerWebCrypto),
  );

const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
  >,
) => effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** The repository generate.py built, commit for commit, so HEAD and every blob are the same. */
const shopRepository = Effect.fn("test.shopRepository")(function* (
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
  return { root, commit };
});

describe("TareMemory writes what the Python tare writes", () => {
  it.effect("raises proposals with the Python's receipts, duplicates and cards", () =>
    run(
      Effect.gen(function* () {
        const { dir, home, expected, expectSameAsPython } = yield* pythonHome;
        const { root } = yield* shopRepository(dir, expected.repo);
        const memory = yield* memoryAt(home);
        const calls: ReadonlyArray<TareMemory.ProposeInput> = [
          {
            kind: "finding",
            text: "Rows are  capped in `ROWS` at 4000, see src/cache.py and config.toml.",
            projects: [" shop "],
            tools: ["python", " "],
            tags: ["cache"],
            why: "it  overflows\notherwise",
            how: "raise ROWS",
            source: " sess-a ",
            excerpt: "ROWS = 4,000 in src/cache.py",
          },
          {
            kind: "finding",
            text: "Rows are capped in ROWS at 4000, see src/cache.py and config.toml always.",
            projects: ["shop"],
            source: "sess-b",
            by: "orchestrator",
          },
          {
            kind: "finding",
            text: "The limit is 3000 rows in `MAX_ROWS`, set in lib/missing.py and docs/guide.md; 12 retries.",
            scope: "universal",
            source: "sess-c",
            excerpt: "the limit is 4,000 rows; 12 retries",
            by: "learner",
          },
          {
            kind: "finding",
            text: "Naïve caching — the café job 😀 never retries.",
            scope: "tool",
            tools: ["cron"],
            source: "sess-d",
            excerpt: "word   \n".repeat(100),
          },
          {
            kind: "preference",
            text: "Use uv for Python, never pip please.",
            when: ["uv", " "],
            scope: "universal",
            source: "sess-e",
            excerpt: "uv please",
            by: "person",
          },
          {
            kind: "finding",
            text: "An old rejected idea about caching tokens again.",
            scope: "universal",
            source: "sess-f",
            excerpt: "again",
          },
          {
            kind: "contest",
            text: "it also hides a slow start",
            target: "cache-fallback-hides-outage",
            source: "sess-g",
            excerpt: "slow start",
          },
          {
            kind: "supersede",
            text: "billing-cache-ttl-v2",
            target: " billing-cache-ttl ",
            scope: "tool",
            source: "sess-h",
          },
          {
            kind: "contest",
            text: "the cap is 5000 now",
            target: CACHE,
            source: "sess-i",
            excerpt: "ROWS = 5000",
          },
        ];
        const raised = yield* Effect.forEach(calls, (call) => memory.propose({ ...call, root }));
        yield* expectSameAsPython("propose");
        expect(raised[2]?.unsupported).toEqual(["`MAX_ROWS`", "lib/missing.py", "3000"]);
        expect(raised[5]?.duplicateOf).toBe("rejected 08aaaaaa: not true");
      }),
    ),
  );

  it.effect("forgets a preference by name", () =>
    run(
      Effect.gen(function* () {
        const { home, expectSameAsPython } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        yield* memory.forget(" use-uv-for-python-never-pip.md ");
        yield* expectSameAsPython("forget");
      }),
    ),
  );

  it.effect("saves a preference, and merges a repeat into the one already saved", () =>
    run(
      Effect.gen(function* () {
        const { home, expectSameAsPython } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        yield* memory.remember({
          text: "Deploys go out on Fridays only. No exceptions.\n\n**Why:** support is staffed",
          when: ["deploy", "release, [train]"],
          scope: "tool",
          tools: ["flyctl"],
          source: "  told   me ",
        });
        yield* memory.remember({
          text: "Sign only with team 4579TV9PFJ.",
          when: ["notarize"],
          scope: "project",
          projects: ["tare"],
          source: "ignored",
        });
        yield* memory.remember({
          text: "Tabs in Makefiles.",
          when: ["makefile"],
          name: "Makefile tabs!",
        });
        yield* expectSameAsPython("remember");
      }),
    ),
  );

  it.effect("refuses what the Python refuses, and changes nothing", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, home } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        const before = yield* walk(home);
        const reason = (input: TareMemory.ProposeInput) =>
          Effect.flip(memory.propose(input)).pipe(Effect.map((error) => error.reason));
        expect(yield* reason({ kind: "finding", text: " \n ", scope: "universal" })).toBe(
          "invalid",
        );
        expect(yield* reason({ kind: "finding", text: "A claim", scope: "everywhere" })).toBe(
          "invalid",
        );
        expect(yield* reason({ kind: "finding", text: "A claim with no project" })).toBe("invalid");
        expect(
          yield* reason({ kind: "preference", text: "A choice", scope: "universal", when: [" "] }),
        ).toBe("invalid");
        expect(yield* reason({ kind: "supersede", text: "new-name" })).toBe("invalid");
        expect(yield* reason({ kind: "contest", text: "wrong", target: "no-such-entry" })).toBe(
          "not-found",
        );
        expect(yield* reason({ kind: "contest", text: "wrong", target: "../settings" })).toBe(
          "invalid",
        );
        // A finding is archived or superseded, never deleted; nor is anything outside the brain.
        expect((yield* Effect.flip(memory.forget(CACHE))).reason).toBe("not-found");
        yield* fs.writeFileString(path.join(home, "settings.md"), "---\nname: x\n---\n\nKeep.\n");
        expect((yield* Effect.flip(memory.forget("../../settings"))).reason).toBe("not-found");
        yield* fs.remove(path.join(home, "settings.md"));
        expect(yield* walk(home)).toEqual(before);
      }),
    ),
  );
});

describe("TareMemory notices entries whose files moved", () => {
  it.effect("pins an entry at first sight, then reports what changed at HEAD", () =>
    run(
      Effect.gen(function* () {
        const { dir, home, expected, expectSameAsPython } = yield* pythonHome;
        const { root, commit } = yield* shopRepository(dir, expected.repo);
        const memory = yield* memoryAt(home);
        const python = expected.scenarios["stale-moved"]!;

        expect(yield* memory.stale({ root })).toEqual(expected.scenarios["stale-first"]!.stale);
        yield* expectSameAsPython("stale-first");

        yield* commit(1);
        expect(
          (yield* memory.stale({ root })).map(({ name, changed }) => ({ name, changed })),
        ).toEqual(python.stale);

        const { findings } = yield* memory.entries;
        const bodies = new Map(
          findings.filter((f) => f.item.scope === "project").map((f) => [f.item.name, f.item.body]),
        );
        const notes: Record<string, string> = {};
        for (const { item } of findings) {
          if (item.scope !== "project" || item.status === "archived") continue;
          if (!item.projects.includes("shop")) continue;
          notes[item.name] = yield* memory.staleNote({
            name: item.name,
            body: item.body,
            links: item.links,
            root,
            bodies,
          });
        }
        expect(notes).toEqual(python.notes);

        // From a subfolder: the repository is found, and its entries are filed under its name.
        expect(yield* memory.attention(`${root}/src`)).toEqual(python.attention);
        expect(
          (yield* memory.reviewDue).map(({ name, reviewBy }) => ({ name, review: reviewBy })),
        ).toEqual(python.review);
        yield* expectSameAsPython("stale-moved");
      }),
    ),
  );

  it("counts 4000 and 4,000 as the same number, and leaves single digits alone", () => {
    expect(Receipts.unsupported("It holds 4000 rows", "holds 4,000 rows")).toEqual([]);
    expect(Receipts.unsupported("It holds 3000 rows", "holds 4,000 rows")).toEqual(["3000"]);
    expect(Receipts.unsupported("Needs Python 3 and 2 workers", "python, workers")).toEqual([]);
    expect(Receipts.unsupported("It holds 4000 rows", " \n ")).toEqual(["no evidence quoted"]);
    // Python's whitespace, not JavaScript's: U+0085 separates words, a byte order mark is text.
    expect(Receipts.unsupported("It runs `a b`", "a\u0085b")).toEqual([]);
    expect(Receipts.unsupported("It holds rows", "\u001c")).toEqual(["no evidence quoted"]);
    expect(Receipts.unsupported("It holds rows", "\ufeff")).toEqual([]);
  });
});

describe("TareMemory recall", () => {
  it.effect("ranks findings as the Python does, and rebuilds when a file goes", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, home, expected } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        for (const { query, project, results } of expected.scenarios.recall!.recall!) {
          const found = yield* memory.recall(query, { project });
          expect(
            found.map((r) => ({ name: r.name, in_scope: r.inScopeHere })),
            `${query} in ${project}`,
          ).toEqual(results.map(({ name, in_scope }) => ({ name, in_scope })));
          found.forEach((r, index) => expect(r.score).toBeCloseTo(results[index]!.score, 12));
          const rest = yield* memory.recall(query, { project, offset: 1 });
          expect(rest.slice(0, results.length - 1).map((r) => r.name)).toEqual(
            results.slice(1).map((r) => r.name),
          );
        }
        // Search made tare.db, but it holds no use table: skill use is still unknown.
        const library = yield* TareLibrary.make({ claudeHome: home });
        expect((yield* library.listSkills).indexed).toBe(false);
        yield* fs.remove(path.join(home, "brain", "findings", "old-cache-lived-in-redis.md"));
        expect(yield* memory.recall("redis", { project: "shop" })).toEqual([]);
      }),
    ),
  );

  it.effect("reads no file on a second listing of an unchanged brain", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, home } = yield* pythonHome;
        let reads = 0;
        const counting = FileSystem.make({
          ...fs,
          readFile: (file) =>
            Effect.suspend(() => {
              reads += 1;
              return fs.readFile(file);
            }),
        });
        const memory = yield* memoryAt(home).pipe(
          Effect.provideService(FileSystem.FileSystem, counting),
        );
        const first = yield* memory.entries;
        const afterFirst = reads;
        expect(first.findings.length + first.preferences.length).toBe(afterFirst);
        expect(yield* memory.entries).toEqual(first);
        expect(reads).toBe(afterFirst);

        const file = path.join(home, "brain", "findings", "billing-cache-ttl.md");
        yield* fs.writeFileString(
          file,
          (yield* fs.readFileString(file)).replace("an hour", "a day"),
        );
        const again = yield* memory.entries;
        expect(reads).toBe(afterFirst + 1);
        expect(again.findings.find((f) => f.stem === "billing-cache-ttl")?.item.summary).toBe(
          "The billing cache drops rows after a day.",
        );

        // Not UTF-8: the Python skips it, and so must this, or a damaged file gets injected.
        yield* fs.writeFile(
          path.join(home, "brain", "findings", "damaged.md"),
          Uint8Array.from([...new TextEncoder().encode("---\nname: damaged\n---\n\nBody "), 0xff]),
        );
        const stems = (yield* memory.entries).findings.map((f) => f.stem);
        expect(stems).not.toContain("damaged");
        expect(stems).toHaveLength(again.findings.length);
      }),
    ),
  );
});

describe("TareMemory lint", () => {
  it.effect("reports repeats, doubles and conflicts, and files each repeat once", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, dir, home, expected } = yield* pythonHome;
        const python = expected.scenarios.lint!;
        const base = path.join(dir, "lint-projects");
        const write = (file: string, text: string) =>
          fs
            .makeDirectory(path.dirname(file), { recursive: true })
            .pipe(Effect.andThen(fs.writeFileString(file, text)));
        yield* write(path.join(home, "CLAUDE.md"), expected.lint.claude_md);
        const memories = new Map(Object.entries(expected.lint.missing));
        for (const [name, project] of Object.entries(expected.lint.projects)) {
          yield* write(path.join(base, name, "CLAUDE.md"), project["CLAUDE.md"]);
          memories.set(path.join(base, name).replaceAll("/", "-"), project.memory);
        }
        for (const [key, files] of memories) {
          for (const [name, text] of Object.entries(files)) {
            yield* write(path.join(home, "projects", key, "memory", name), text);
          }
        }
        const show = (entry: LintRef) => {
          let ref = entry.ref.replace(base, "@BASE@").replace(home, "@HOME@");
          for (const key of memories.keys()) {
            ref = ref.replace(key, `@KEY:${key.split("-").at(-1)}@`);
          }
          return { store: entry.store, project: entry.project, ref, text: entry.text };
        };

        const memory = yield* memoryAt(home, 0x41);
        const journal = path.join(home, "brain", "proposals.jsonl");
        const was = yield* fs.readFileString(journal);
        const report = yield* memory.lint;
        expect({
          repeats: report.repeats.map((group) => group.map(show)),
          twice: report.twice.map((group) => group.map(show)),
          conflicts: report.conflicts.map((pair) => pair.map(show)),
        }).toEqual(python.report);

        const filed = yield* memory.proposePromotions(report);
        expect(filed.map((id) => id.slice(0, 8))).toEqual(python.filed);
        expect((yield* fs.readFileString(journal)).slice(was.length)).toBe(python.journal);
        expect(yield* memory.proposePromotions(yield* memory.lint)).toEqual(python.again);
        expect(yield* memory.promote(["no such repeat"])).toEqual([]);
      }),
    ),
  );
});
