/**
 * One line on what tare's memory is waiting for (`tare hookline`): proposals nobody has decided,
 * this repository's saved facts whose files moved, entries due for review. Nothing in the usual
 * case; the adapters send it once and again when it changes.
 */
import * as Format from "@t3tools/tare-library/format";
import * as Injection from "@t3tools/tare-library/injection";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import type { TareContributor } from "../TareContributors.ts";

/**
 * How long a count stands while tare's files are unchanged. Whether a saved fact is out of date
 * depends on the repository's HEAD too, and asking git on every turn would slow each one down.
 */
const RECOUNT_AFTER_MS = 5 * 60_000;
const COUNT_WITHIN = Duration.seconds(5);
const FOLDERS_KEPT = 256;

interface Counted {
  readonly signature: string;
  readonly atMs: number;
  readonly line: string;
}

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const store = yield* TareLibrary.TareLibraryStore;
  const memory = yield* TareMemory.TareMemory;
  const journals = [
    store.journalPath,
    path.join(store.brainDir, "decisions.jsonl"),
    path.join(store.tareDir, "pins.json"),
  ];
  const counted = new Map<string, Counted>();

  /** Everything the counts are read from, by modification time and size: no file is opened. */
  const signature = Effect.gen(function* () {
    const files = yield* Effect.forEach(journals, (file) =>
      fs.stat(file).pipe(
        Effect.map(
          (info) =>
            `${Option.match(info.mtime, { onNone: () => 0, onSome: (at) => at.getTime() })}:${info.size}`,
        ),
        Effect.orElseSucceed(() => ""),
      ),
    );
    const { findings, preferences } = yield* memory.entries;
    return [
      Format.formatDay(yield* store.today),
      ...files,
      ...[...findings, ...preferences].map((loaded) => `${loaded.path}:${loaded.mtimeMs}`),
    ].join("|");
  });

  const line = Effect.fn("attentionNotice.line")(function* (cwd: string) {
    const nowMs = yield* Clock.currentTimeMillis;
    const held = counted.get(cwd);
    if (
      held !== undefined &&
      nowMs - held.atMs < RECOUNT_AFTER_MS &&
      held.signature === (yield* signature)
    ) {
      return held.line;
    }
    // Counting asks git once per saved fact; a repository that answers slowly costs the turn
    // this long at most, and the line waits for the next count.
    const text = yield* memory
      .attention(cwd)
      .pipe(
        Effect.map(Injection.attentionLine),
        Effect.timeoutOption(COUNT_WITHIN),
        Effect.map(Option.getOrElse(() => "")),
      );
    counted.delete(cwd);
    if (counted.size >= FOLDERS_KEPT) counted.delete(counted.keys().next().value ?? "");
    // Signed after counting: the count itself pins an entry it sees for the first time.
    counted.set(cwd, { signature: yield* signature, atMs: nowMs, line: text });
    return text;
  });

  const contributor: TareContributor = {
    name: "attentionNotice",
    area: "injection",
    replaces: "hookline",
    // A steer that is not told its folder says nothing: a count without this repository's
    // out-of-date facts would read as a change and be sent again.
    turnContext: ({ cwd }) =>
      cwd === null
        ? Effect.succeed([])
        : Effect.map(line(cwd), (text) => (text === "" ? [] : [{ key: "tare_attention", text }])),
  };
  return contributor;
});
