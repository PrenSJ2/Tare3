import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as Scope from "effect/Scope";
import { parseFinding, parsePreference, utcIsoSeconds } from "@t3tools/tare-library/format";

import type { AskRequest, KnownEntry, PassInput, ProposalRequest } from "../src/Learner.ts";

/** The moment every golden fixture was written at by the Python tare (`fixtures/generate.py`). */
export const PYTHON_NOW_MS = Date.UTC(2026, 11, 21, 9, 30, 0);

export const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
  >,
) => effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

export const golden = Effect.fn("test.golden")(function* (...parts: ReadonlyArray<string>) {
  const path = yield* Path.Path;
  return path.join(import.meta.dirname, "fixtures", "golden", ...parts);
});

export const readGolden = Effect.fn("test.readGolden")(function* (...parts: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(yield* golden(...parts));
});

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

export const tempHome = Effect.fn("test.tempHome")(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "tare-learner-" }));
});

export const writeFile = Effect.fn("test.writeFile")(function* (file: string, content: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, content);
});

/** A transcript the developer typed `typed` into, last written `ageSeconds` before the fixtures' moment. */
export const writeSession = Effect.fn("test.writeSession")(function* (input: {
  readonly home: string;
  readonly stem: string;
  readonly typed: ReadonlyArray<string>;
  readonly ageSeconds: number;
  readonly cwd?: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(input.home, "projects", "-Users-x-shop", `${input.stem}.jsonl`);
  const lines = input.typed.flatMap((said, index) => [
    ...(index
      ? [{ type: "assistant", message: { content: [{ type: "text", text: "Done." }] } }]
      : []),
    { type: "user", cwd: input.cwd ?? "/Users/x/shop", message: { content: said } },
  ]);
  yield* writeFile(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  const at = PYTHON_NOW_MS / 1000 - input.ageSeconds;
  yield* fs.utimes(file, at, at);
  return file;
});

/** The findings and preferences under `home/brain`, as the pass is told of them. */
const entriesIn = Effect.fn("test.entriesIn")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries: KnownEntry[] = [];
  for (const [folder, parse] of [
    ["findings", parseFinding],
    ["preferences", parsePreference],
  ] as const) {
    const directory = path.join(home, "brain", folder);
    const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
    for (const name of names.filter((file) => file.endsWith(".md")).toSorted()) {
      const entry = parse(name.slice(0, -3), yield* fs.readFileString(path.join(directory, name)));
      if (entry) {
        entries.push({
          kind: entry.kind,
          name: entry.name,
          body: entry.body,
          superseded: entry.supersededBy !== null,
        });
      }
    }
  }
  return entries;
});

/** Git with a fixed identity; commits are dated an hour before the fixtures' moment. */
export const git = Effect.fn("test.git")(function* (repo: string, ...args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const at = utcIsoSeconds(PYTHON_NOW_MS - 3_600_000);
  const output = yield* spawner.string(
    ChildProcess.make(
      "git",
      [
        "-C",
        repo,
        "-c",
        "user.email=t@t",
        "-c",
        "user.name=t",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { stdin: "ignore", env: { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }, extendEnv: true },
    ),
  );
  return output.trim();
});

export const makeRepo = Effect.fn("test.makeRepo")(function* (
  repo: string,
  commits: ReadonlyArray<readonly [subject: string, body: string]>,
) {
  const path = yield* Path.Path;
  yield* writeFile(path.join(repo, ".keep"), "");
  yield* git(repo, "init", "-q");
  for (const [index, [subject, body]] of commits.entries()) {
    yield* writeFile(path.join(repo, `f${index}.txt`), String(index));
    yield* git(repo, "add", "-A");
    yield* git(repo, "commit", "-q", "-m", subject, "-m", body);
  }
});

/**
 * What a pass is handed, faked: the model answers from `reply`, proposals are numbered as the
 * fixtures' are and remembered as pending, each a card of its own, and memory is read from the
 * files under `home/brain`.
 */
export const fakePorts = (
  home: string,
  reply: (request: AskRequest) => string,
  overrides: Partial<PassInput> = {},
) => {
  const asked: AskRequest[] = [];
  const proposed: ProposalRequest[] = [];
  const services = Effect.provide(NodeServices.layer);
  const input: PassInput = {
    ask: (request) =>
      Effect.sync(() => {
        asked.push(request);
        return reply(request);
      }),
    propose: (request) =>
      Effect.sync(() => {
        proposed.push(request);
        return Option.some(`${String(proposed.length).padStart(2, "0")}${"a".repeat(30)}`);
      }),
    known: entriesIn(home).pipe(
      Effect.map((entries) => ({
        entries,
        pending: proposed.map((request) => ({ text: request.text, sources: [request.source] })),
        rejected: [],
        sources: proposed.map((request) => request.source),
      })),
      Effect.orDie,
      services,
    ),
    recall: () => Effect.succeed([]),
    rebuildCapabilities: Effect.succeed({
      transcripts: 3,
      invocations: 9,
      tagged: 1,
      tag_failed: 0,
    }),
    projects: Effect.succeed([]),
    ...overrides,
  };
  return { input, asked, proposed };
};
