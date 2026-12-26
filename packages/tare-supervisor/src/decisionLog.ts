/**
 * The supervisor's decision log, `<claude home>/swarm/supervisor.jsonl`, in the line shape the
 * Python writes (`supervisor.record`): `at` first, then the entry's keys in order. A line is one
 * `O_APPEND` write, so it is safe beside the Python, which appends the same way. An entry with a
 * `level` was decided in front of the developer; the Python's detached runs write none.
 */
import type { TareAutonomyLevel } from "@t3tools/contracts/tareLibrary";
import { utcIsoSeconds } from "@t3tools/tare-library/format";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import type { Ending } from "./ending.ts";
import { head, isRecord, pythonJsonAscii } from "./python.ts";
import type { Verdict } from "./screen.ts";

/** A line as read: older lines lack newer keys, so every key is optional. */
export type DecisionEntry = Readonly<Record<string, unknown>>;

interface Stop {
  /** The repository the conversation works in, as the log keys it. */
  readonly repo: string;
  readonly session: string;
  readonly level: TareAutonomyLevel;
  /** Continues before this stop; the log counts rounds from one. */
  readonly continues: number;
}

/** A stop handed back before any verdict: the idle limit, or a judge with no usable answer. */
export const handbackEntry = (stop: Stop, why: string): DecisionEntry => ({
  repo: stop.repo,
  session: stop.session,
  event: "handback",
  why,
  round: stop.continues + 1,
  level: stop.level,
  ...(stop.level === "high" ? { where: "tab" } : {}),
});

/** A decided stop. `said` is the ending judge's answer at `high`, absent for a review. */
export const verdictEntry = (stop: Stop, verdict: Verdict, said?: Ending): DecisionEntry => ({
  repo: stop.repo,
  session: stop.session,
  event: said?.answer === "waiting" ? "waiting" : verdict.action,
  why: verdict.why,
  message: head(verdict.message, 600),
  ...(said ? { answer: said.answer } : {}),
  ...(said?.items?.length ? { items: said.items.map((item) => head(item.task, 200)) } : {}),
  round: stop.continues + 1,
  level: stop.level,
  ...(said ? { where: "tab", by: "router" } : {}),
  ...(said?.approach ? { approach: said.approach } : {}),
});

/** `json.dumps({"at": now, **entry}) + "\n"`. */
export const renderLine = (entry: DecisionEntry, epochMs: number) =>
  `${pythonJsonAscii({ at: utcIsoSeconds(epochMs), ...entry })}\n`;

/** `supervisor.recent` over the log's text: the last `limit` entries, oldest first. */
export function recentEntries(log: string, limit: number, repo: string | null = null) {
  const out: DecisionEntry[] = [];
  const lines = log.split("\n");
  for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
    let entry: unknown;
    try {
      entry = JSON.parse(lines[i]!);
    } catch {
      continue;
    }
    if (isRecord(entry) && (repo === null || entry.repo === repo)) out.push(entry);
  }
  return out.toReversed();
}

const logFile = Effect.fn("TareSupervisor.logFile")(function* (claudeHome: string) {
  const path = yield* Path.Path;
  return path.join(claudeHome, "swarm", "supervisor.jsonl");
});

export const append = Effect.fn("TareSupervisor.appendDecision")(function* (
  claudeHome: string,
  entry: DecisionEntry,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = yield* logFile(claudeHome);
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, renderLine(entry, yield* Clock.currentTimeMillis), { flag: "a" });
});

/** The log's last `limit` entries, oldest first; none when there is no log yet. */
export const recent = Effect.fn("TareSupervisor.recentDecisions")(function* (
  claudeHome: string,
  limit: number,
  repo: string | null = null,
) {
  const fs = yield* FileSystem.FileSystem;
  const log = yield* fs.readFileString(yield* logFile(claudeHome)).pipe(
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed("") : Effect.fail(error),
    }),
  );
  return recentEntries(log, limit, repo);
});
