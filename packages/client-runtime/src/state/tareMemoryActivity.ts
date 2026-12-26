import type { TareMemoryActivity } from "@t3tools/contracts/tareLibrary";
import { msg, type M } from "gt-i18n";

/** Inside this, a read or a write happened "just now": a conversation is likely still on it. */
export const TARE_MEMORY_JUST_NOW_MS = 2 * 60_000;

export type TareMemoryRecency = "now" | "recent";

export interface TareMemoryUseTime {
  readonly recency: TareMemoryRecency;
  /** How long ago, as a label says it: whole minutes, and whole hours past the first. */
  readonly minutes: number;
}

/** When an entry was last put in front of a conversation and last written, if lately. */
export interface TareMemoryUse {
  readonly read: TareMemoryUseTime | null;
  readonly written: TareMemoryUseTime | null;
}

/** What the map draws round a node: which of the two happened, and how lately. */
export interface TareMemoryMark {
  readonly read: TareMemoryRecency | null;
  readonly written: TareMemoryRecency | null;
}

const NO_USES: ReadonlyMap<string, TareMemoryUse> = new Map();
const NO_MARKS: ReadonlyMap<string, TareMemoryMark> = new Map();

function useTime(at: number | null, activity: TareMemoryActivity): TareMemoryUseTime | null {
  if (at === null) return null;
  const ago = Math.max(0, activity.at - at);
  if (ago > activity.windowMs) return null;
  const minutes = Math.floor(ago / 60_000);
  return {
    recency: ago < TARE_MEMORY_JUST_NOW_MS ? "now" : "recent",
    minutes: minutes < 60 ? minutes : Math.floor(minutes / 60) * 60,
  };
}

const sameTime = (left: TareMemoryUseTime | null, right: TareMemoryUseTime | null) =>
  left?.recency === right?.recency && left?.minutes === right?.minutes;

function sameMap<Value>(
  left: ReadonlyMap<string, Value>,
  right: ReadonlyMap<string, Value>,
  same: (left: Value, right: Value) => boolean,
) {
  if (left.size !== right.size) return false;
  for (const [name, value] of left) {
    const other = right.get(name);
    if (other === undefined || !same(value, other)) return false;
  }
  return true;
}

/**
 * Each recently used entry by name. Ages are counted from the server's clock, and `held` (the
 * last answer) is given back when nothing a label shows has changed, so a list that is asked
 * again every few seconds redraws about once a minute.
 */
export function tareMemoryUses(
  activity: TareMemoryActivity | null,
  held: ReadonlyMap<string, TareMemoryUse> = NO_USES,
): ReadonlyMap<string, TareMemoryUse> {
  const next = new Map<string, TareMemoryUse>();
  for (const entry of activity?.entries ?? []) {
    const read = useTime(entry.readAt, activity!);
    const written = useTime(entry.writtenAt, activity!);
    if (read !== null || written !== null) next.set(entry.name, { read, written });
  }
  return sameMap(
    held,
    next,
    (left, right) => sameTime(left.read, right.read) && sameTime(left.written, right.written),
  )
    ? held
    : next;
}

/** The map's marks, the same object until an entry's ring would be drawn differently. */
export function tareMemoryMarks(
  uses: ReadonlyMap<string, TareMemoryUse>,
  held: ReadonlyMap<string, TareMemoryMark> = NO_MARKS,
): ReadonlyMap<string, TareMemoryMark> {
  const next = new Map<string, TareMemoryMark>();
  for (const [name, use] of uses) {
    next.set(name, { read: use.read?.recency ?? null, written: use.written?.recency ?? null });
  }
  return sameMap(
    held,
    next,
    (left, right) => left.read === right.read && left.written === right.written,
  )
    ? held
    : next;
}

const hours = (time: TareMemoryUseTime) => Math.floor(time.minutes / 60);

function usedLabel(time: TareMemoryUseTime, resolve: M): string {
  if (time.recency === "now") {
    return resolve(msg({ context: "a memory entry was given to a conversation" })`used just now`);
  }
  return time.minutes < 60
    ? resolve(
        msg({
          context: "a memory entry was given to a conversation",
        })`used ${{ minutes: time.minutes }} min ago`,
      )
    : resolve(
        msg({
          context: "a memory entry was given to a conversation",
        })`used ${{ hours: hours(time) }} h ago`,
      );
}

function savedLabel(time: TareMemoryUseTime, resolve: M): string {
  if (time.recency === "now") {
    return resolve(msg({ context: "a memory entry's file was written" })`saved just now`);
  }
  return time.minutes < 60
    ? resolve(
        msg({
          context: "a memory entry's file was written",
        })`saved ${{ minutes: time.minutes }} min ago`,
      )
    : resolve(
        msg({
          context: "a memory entry's file was written",
        })`saved ${{ hours: hours(time) }} h ago`,
      );
}

/** One quiet line for a row: the later of its read and its write; null when neither is recent. */
export function tareMemoryUseLabel(use: TareMemoryUse | undefined, resolve: M): string | null {
  if (use === undefined) return null;
  const { read, written } = use;
  if (read !== null && (written === null || read.minutes <= written.minutes)) {
    return usedLabel(read, resolve);
  }
  return written === null ? null : savedLabel(written, resolve);
}

/** A row's second line with its recent use on the end, when it has one. */
export function withTareMemoryUse(
  line: string,
  use: TareMemoryUse | undefined,
  resolve: M,
): string {
  const lately = tareMemoryUseLabel(use, resolve);
  return lately === null ? line : line === "" ? lately : `${line} · ${lately}`;
}

function agoLabel(time: TareMemoryUseTime, resolve: M): string {
  if (time.recency === "now") return resolve(msg({ context: "how long ago" })`just now`);
  return time.minutes < 60
    ? resolve(msg({ context: "how long ago" })`${{ minutes: time.minutes }} min ago`)
    : resolve(msg({ context: "how long ago" })`${{ hours: hours(time) }} h ago`);
}

/** The entry detail's facts: when it was last used and last saved, each only if recent. */
export function tareMemoryUseDetail(
  use: TareMemoryUse | undefined,
  resolve: M,
): ReadonlyArray<{ readonly label: string; readonly value: string }> {
  const read = use?.read ?? null;
  const written = use?.written ?? null;
  return [
    ...(read === null
      ? []
      : [
          {
            label: resolve(
              msg({ context: "when a memory entry was last given to a conversation" })`Last used`,
            ),
            value: agoLabel(read, resolve),
          },
        ]),
    ...(written === null
      ? []
      : [
          {
            label: resolve(
              msg({ context: "when a memory entry's file was last written" })`Last saved`,
            ),
            value: agoLabel(written, resolve),
          },
        ]),
  ];
}
