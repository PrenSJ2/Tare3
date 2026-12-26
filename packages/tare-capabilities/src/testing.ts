/** A scratch `~/.claude` for tests. Nothing here may touch the developer's real one. */
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as Scope from "effect/Scope";

import type * as Store from "./store.ts";

export const run = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
  >,
) => effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** Resolved, because macOS keeps its temp folder behind a symlink and tare resolves links. */
export const tempHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "tare-capabilities-" }));
});

export const write = Effect.fn("test.write")(function* (
  home: string,
  relative: string,
  content: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(home, relative);
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, content);
});

/** A link at `relative` pointing at `target`, which may be relative or not exist. */
export const link = Effect.fn("test.link")(function* (
  home: string,
  relative: string,
  target: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(home, relative);
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.symlink(target, file);
});

export const capability = (name: string, description = "Does a thing.") =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\nBody\n`;

const manifestHolding = (skill: string) =>
  JSON.stringify({ agents: {}, skills: { [skill]: { restored: false } } });

/** What `vault.stash` leaves: the skill moved into the vault and listed in its manifest. */
export const stashSkill = Effect.fn("test.stashSkill")(function* (home: string, name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.join(home, "vault", "skills"), { recursive: true });
  yield* fs.rename(path.join(home, "skills", name), path.join(home, "vault", "skills", name));
  yield* write(home, "vault/.git", "gitdir: elsewhere\n");
  yield* write(home, "vault/manifest.json", manifestHolding(name));
});

export const nodesById = (db: Store.Store) =>
  new Map(
    db
      .prepare("SELECT * FROM nodes")
      .all()
      .map((row) => [String(row.id), { ...row }]),
  );
