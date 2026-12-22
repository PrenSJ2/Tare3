/**
 * The brain's findings and preferences, parsed once and kept until a file's modification time or
 * size changes, so a caller that runs on every turn lists two directories and reads nothing.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as Format from "./format.ts";

export interface Loaded<Item> {
  /** The file name without `.md`: what a decision or a pin names it by. */
  readonly stem: string;
  readonly path: string;
  readonly mtimeMs: number;
  readonly item: Item;
}

interface Cached<Item> {
  readonly mtimeMs: number;
  readonly size: bigint;
  readonly loaded: Loaded<Item> | null;
}

/** Python reads these as strict UTF-8 and keeps a leading byte order mark; so does this. */
const decodeStrict = (bytes: Uint8Array) => {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
};

export const make = Effect.fn("TareMemoryCache.make")(function* (dirs: {
  readonly findingsDir: string;
  readonly prefsDir: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const directory = <Item>(dir: string, parse: (stem: string, text: string) => Item | null) => {
    let cache = new Map<string, Cached<Item>>();
    return Effect.gen(function* () {
      const names = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => [] as string[]));
      const next = new Map<string, Cached<Item>>();
      for (const name of names.filter((n) => n.endsWith(".md")).toSorted()) {
        const file = path.join(dir, name);
        const info = yield* fs.stat(file).pipe(Effect.option);
        if (Option.isNone(info) || info.value.type !== "File") continue;
        const mtimeMs = Option.match(info.value.mtime, {
          onNone: () => 0,
          onSome: (at) => at.getTime(),
        });
        const size = BigInt(info.value.size);
        const held = cache.get(name);
        if (held && held.mtimeMs === mtimeMs && held.size === size) {
          next.set(name, held);
          continue;
        }
        const stem = name.slice(0, -3);
        // A file that is not UTF-8 or has no frontmatter is a note somebody dropped in: skipped.
        const text = yield* fs.readFile(file).pipe(Effect.map(decodeStrict), Effect.option);
        const item = Option.isSome(text) && text.value !== null ? parse(stem, text.value) : null;
        next.set(name, {
          mtimeMs,
          size,
          loaded: item === null ? null : { stem, path: file, mtimeMs, item },
        });
      }
      cache = next;
      return [...next.values()].flatMap((entry) => (entry.loaded ? [entry.loaded] : []));
    });
  };

  const findings = directory(dirs.findingsDir, Format.parseFinding);
  const preferences = directory(dirs.prefsDir, Format.parsePreference);

  /** `brain.load()` and `prefs.load()`: every readable entry, in file name order. */
  const load = Effect.all({ findings, preferences }).pipe(Effect.withSpan("TareMemoryCache.load"));

  return { load };
});
