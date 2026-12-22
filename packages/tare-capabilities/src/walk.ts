/** Filesystem questions the scanners and the miner both ask. */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/**
 * A folder tare reads exists and could not be listed. Carrying on with an empty listing would
 * delete every row that folder accounts for.
 */
export class CapabilityScanError extends Schema.TaggedError<CapabilityScanError>()(
  "CapabilityScanError",
  {
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `tare could not list ${this.path}.`;
  }
}

const MAX_SYMLINK_HOPS = 40;

export const exists = (file: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.exists(file)),
    Effect.orElseSucceed(() => false),
  );

/** What a path is once links are followed; null when nothing is there. */
export const typeOf = (file: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.stat(file)),
    Effect.map((info) => info.type),
    Effect.orElseSucceed(() => null),
  );

export const isSymlink = (file: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.readLink(file)),
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

/**
 * Python's `Path.rglob`: every entry under `root` whose name matches, as path parts, never
 * descending into a linked folder. A recursive `readDirectory` follows those links, so a plugin
 * that links to a shared folder would grow skills it does not have. Fails only on `root` itself.
 */
export const walk = Effect.fn("TareCapabilities.walk")(function* (
  root: string,
  matches: (name: string) => boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found: string[][] = [];
  const pending: string[][] = [];
  const visit = (parts: string[], names: ReadonlyArray<string>) =>
    Effect.forEach(
      names,
      Effect.fnUntraced(function* (name) {
        if (matches(name)) {
          found.push([...parts, name]);
          return;
        }
        const entry = path.join(root, ...parts, name);
        if ((yield* typeOf(entry)) === "Directory" && !(yield* isSymlink(entry))) {
          pending.push([...parts, name]);
        }
      }),
      { discard: true },
    );
  yield* visit([], yield* fs.readDirectory(root));
  while (pending.length > 0) {
    const parts = pending.pop()!;
    const names = yield* fs
      .readDirectory(path.join(root, ...parts))
      .pipe(Effect.orElseSucceed((): string[] => []));
    yield* visit(parts, names);
  }
  return found;
});

/**
 * `Path.resolve(strict=False)`: every link followed the way the kernel does, and the part of the
 * path that is not there kept as written, so a link whose target was removed still says where it
 * pointed. Null for a loop. `FileSystem.realPath` cannot do this: it fails on a missing target.
 */
export const resolveLoose = Effect.fn("TareCapabilities.resolveLoose")(function* (start: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const absolute = path.resolve(start);
  let current = path.parse(absolute).root;
  const pending = absolute.slice(current.length).split(path.sep).toReversed();
  let hops = 0;
  while (pending.length > 0) {
    const part = pending.pop()!;
    if (part === "" || part === ".") continue;
    if (part === "..") {
      current = path.dirname(current);
      continue;
    }
    const next = path.join(current, part);
    const link = yield* fs.readLink(next).pipe(Effect.option);
    if (link._tag === "None") {
      current = next;
      continue;
    }
    hops += 1;
    if (hops > MAX_SYMLINK_HOPS) return null;
    const targetRoot = path.isAbsolute(link.value) ? path.parse(link.value).root : "";
    if (targetRoot) current = targetRoot;
    pending.push(...link.value.slice(targetRoot.length).split(path.sep).toReversed());
  }
  return current;
});
