/**
 * Which memory was used lately. A read is a line of `tare/injections.jsonl`, the record of what a
 * prompt was told; a write is the entry's own file changing, which is what saving, keeping,
 * confirming and editing all do. Search (`recall`) is not journalled, so it is not a read here.
 */
import type { TareMemoryActivity } from "@t3tools/contracts/tareLibrary";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as Format from "./format.ts";

export const WINDOW_MS = 24 * 60 * 60_000;
// The journal only grows. A day of prompts fits in this many times over, and what does not fit
// is older than what does.
const TAIL_BYTES = 256 * 1024;

/** The end of `file`, and whether it starts partway through a line. */
const tail = Effect.fn("TareActivity.tail")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const handle = yield* fs.open(file, { flag: "r" });
  const size = (yield* handle.stat).size;
  const from = size > BigInt(TAIL_BYTES) ? size - BigInt(TAIL_BYTES) : 0n;
  if (from > 0n) yield* handle.seek(from, "start");
  const decoder = new TextDecoder();
  let text = "";
  let held = 0;
  while (held < TAIL_BYTES) {
    const read = yield* handle.readAlloc(TAIL_BYTES - held);
    if (read._tag === "None" || read.value.length === 0) break;
    text += decoder.decode(read.value, { stream: true });
    held += read.value.length;
  }
  return { text, cut: from > 0n };
}, Effect.scoped);

/** The last time each name was injected at or after `sinceMs`, by the name the journal gives. */
export function lastReads(
  journal: { readonly text: string; readonly cut: boolean },
  sinceMs: number,
): Map<string, number> {
  const lines = journal.text.split(/\r?\n|\r/);
  const reads = new Map<string, number>();
  for (const line of journal.cut ? lines.slice(1) : lines) {
    const record = Format.parseJsonObject(line);
    const at = typeof record?.at === "string" ? Date.parse(record.at) : Number.NaN;
    if (Number.isNaN(at) || at < sinceMs || !Array.isArray(record?.names)) continue;
    for (const name of record.names) {
      if (typeof name === "string" && at > (reads.get(name) ?? 0)) reads.set(name, at);
    }
  }
  return reads;
}

export const read = Effect.fn("TareActivity.read")(function* (input: {
  readonly journal: string;
  readonly nowMs: number;
  /** `name` is what the journal calls an entry; `stem` is what the memory list does. */
  readonly entries: ReadonlyArray<{
    readonly stem: string;
    readonly name: string;
    readonly mtimeMs: number;
    /** Archived or superseded: that changed the file too, and it was not a save. */
    readonly retired: boolean;
  }>;
}) {
  const since = input.nowMs - WINDOW_MS;
  const reads = lastReads(
    yield* tail(input.journal).pipe(Effect.orElseSucceed(() => ({ text: "", cut: false }))),
    since,
  );
  const entries: Array<TareMemoryActivity["entries"][number]> = [];
  for (const entry of input.entries) {
    const readAt = reads.get(entry.name) ?? null;
    const writtenAt = !entry.retired && entry.mtimeMs >= since ? entry.mtimeMs : null;
    if (readAt !== null || writtenAt !== null)
      entries.push({ name: entry.stem, readAt, writtenAt });
  }
  return { at: input.nowMs, windowMs: WINDOW_MS, entries } satisfies TareMemoryActivity;
});
