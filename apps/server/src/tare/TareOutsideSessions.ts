/**
 * Claude Code sessions the developer started in a terminal, read from Claude Code's own records
 * (`<claude home>/sessions/<pid>.json`). Read-only on purpose: the Python typed into one by
 * scripting iTerm and closed one by signalling its pid, and no file reaches a running session.
 */
import {
  TARE_OUTSIDE_SESSION_MESSAGE_MAX,
  TARE_OUTSIDE_SESSIONS_MAX,
  type TareOutsideSession,
  type TareOutsideSessionList,
  type TareOutsideSessionState,
} from "@t3tools/contracts/tare/outsideSessions";
import {
  lastAssistantText,
  turnsFromClaudeTranscriptText,
} from "@t3tools/tare-supervisor/conversation";
import { recentEntries } from "@t3tools/tare-supervisor/decisionLog";
import { isRecord } from "@t3tools/tare-supervisor/python";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ProcessRunner from "../processRunner.ts";
import * as TareEngine from "./TareEngine.ts";

export class TareOutsideSessions extends Context.Service<
  TareOutsideSessions,
  {
    /** Never fails: a record, transcript or process table that cannot be read lists less. */
    readonly list: Effect.Effect<TareOutsideSessionList>;
  }
>()("t3/tare/TareOutsideSessions") {}

export interface ProcessRow {
  readonly pid: number;
  readonly ppid: number;
  /** The process's argv, as `ps -o command=` prints it. */
  readonly command: string;
}

const RECORDS_READ_MAX = 200;
const RECORD_BYTES_MAX = 64 * 1024;
const TRANSCRIPT_TAIL_BYTES = 256 * 1024;
const DECISIONS_TAIL_BYTES = 256 * 1024;
const DECISIONS_READ = 200;
/** An idle session is the developer's to answer for this long, then only idle (the Python's reap age). */
const WAITING_SECONDS = 24 * 3600;
/** The supervisor's verdict is written inside the Stop hook, so up to this long before the stop shows. */
const VERDICT_LEAD_SECONDS = 200;
const ANCESTORS_MAX = 64;

const CLAUDE_EXECUTABLE = /(^|\/)claude$/;
const PS_ROW = /^\s*(\d+)\s+(\d+)\s+(.*)$/;

export const parseProcessTable = (stdout: string): ProcessRow[] =>
  stdout.split("\n").flatMap((line) => {
    const match = PS_ROW.exec(line);
    return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3]! }] : [];
  });

const text = (value: unknown) => (typeof value === "string" ? value : "");
const epochSeconds = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value / 1000 : null;

interface SessionRecord {
  readonly pid: number;
  readonly id: string;
  readonly name: string;
  readonly cwd: string;
  readonly status: string;
  readonly since: number | null;
  readonly promptedAt: number | null;
}

/** One `<pid>.json`; null for anything that is not an interactive session's record. */
function parseRecord(raw: string): SessionRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const { pid } = parsed;
  const id = text(parsed.sessionId);
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0 || id === "") return null;
  // Sessions an app runs through the SDK (Tare3's own threads among them) are not interactive.
  const kind = text(parsed.kind);
  if (kind !== "" && kind !== "interactive") return null;
  return {
    pid,
    id,
    name: text(parsed.name),
    cwd: text(parsed.cwd),
    status: text(parsed.status),
    since: epochSeconds(parsed.statusUpdatedAt) ?? epochSeconds(parsed.updatedAt),
    promptedAt: epochSeconds(parsed.promptedAt),
  };
}

/** Whether `pid` is `ancestor` or was started, however far down, by it. */
function descendsFrom(pid: number, ancestor: number, table: ReadonlyMap<number, ProcessRow>) {
  let current: number | undefined = pid;
  for (let hops = 0; current !== undefined && current > 1 && hops < ANCESTORS_MAX; hops++) {
    if (current === ancestor) return true;
    current = table.get(current)?.ppid;
  }
  return false;
}

const ORDER: Readonly<{ [state in TareOutsideSessionState]: number }> = {
  waiting: 0,
  working: 1,
  idle: 2,
};

export const make = Effect.fn("TareOutsideSessions.make")(function* (options: {
  readonly claudeHome: string;
  /** Every process on the machine; empty when it cannot be read, which lists nothing. */
  readonly processes: Effect.Effect<ReadonlyArray<ProcessRow>>;
  /** This server: what it started is one of its own threads, listed as a conversation already. */
  readonly ownPid: number;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sessionsDir = path.join(options.claudeHome, "sessions");

  /** The last `bytes` of a file as text, from its first whole line; empty when it cannot be read. */
  const tail = Effect.fn("TareOutsideSessions.tail")(
    function* (file: string, bytes: number) {
      const size = Number((yield* fs.stat(file)).size);
      const offset = Math.max(0, size - bytes);
      const chunks = yield* Stream.runCollect(
        fs.stream(file, { offset: BigInt(offset), bytesToRead: bytes }),
      );
      const read = Buffer.concat(chunks).toString("utf8");
      return offset === 0 ? read : read.slice(read.indexOf("\n") + 1);
    },
    Effect.orElseSucceed(() => ""),
  );

  const lastMessage = (record: SessionRecord) =>
    // Claude Code files a transcript under its folder's path with every other character a dash.
    tail(
      path.join(
        options.claudeHome,
        "projects",
        record.cwd.replace(/[^A-Za-z0-9]/g, "-"),
        `${record.id}.jsonl`,
      ),
      TRANSCRIPT_TAIL_BYTES,
    ).pipe(
      Effect.map((transcript) => {
        const said = lastAssistantText(turnsFromClaudeTranscriptText(transcript)).trim();
        return said.length > TARE_OUTSIDE_SESSION_MESSAGE_MAX
          ? `…${said.slice(-TARE_OUTSIDE_SESSION_MESSAGE_MAX).trimStart()}`
          : said;
      }),
    );

  /** Sessions whose last stop the supervisor judged finished, by when it said so. */
  const finished = tail(
    path.join(options.claudeHome, "swarm", "supervisor.jsonl"),
    DECISIONS_TAIL_BYTES,
  ).pipe(
    Effect.map((log) => {
      const stops = new Map<string, number>();
      for (const entry of recentEntries(log, DECISIONS_READ)) {
        const session = text(entry.session);
        if (session === "" || !entry.level) continue;
        const at = Date.parse(text(entry.at)) / 1000;
        if (entry.event === "stop" && Number.isFinite(at)) stops.set(session, at);
        else stops.delete(session);
      }
      return stops;
    }),
  );

  const stateOf = (
    record: SessionRecord,
    now: number,
    stops: ReadonlyMap<string, number>,
  ): TareOutsideSessionState => {
    // `shell`: quiet until a command it left running finishes, which wakes it.
    if (record.status === "busy" || record.status === "shell") return "working";
    if (record.status !== "idle" || record.since === null) return "idle";
    if (now - record.since > WAITING_SECONDS) return "idle";
    // Opened and never given anything: it asked for nothing.
    if (record.promptedAt === null && record.name === "") return "idle";
    const stopped = stops.get(record.id);
    if (stopped !== undefined && stopped >= record.since - VERDICT_LEAD_SECONDS) return "idle";
    return "waiting";
  };

  const list: TareOutsideSessions["Service"]["list"] = Effect.gen(function* () {
    const names = (yield* fs
      .readDirectory(sessionsDir)
      .pipe(Effect.orElseSucceed((): string[] => [])))
      .filter((name) => /^\d+\.json$/.test(name))
      .toSorted()
      .slice(0, RECORDS_READ_MAX);
    if (names.length === 0) return { sessions: [] };
    const table = new Map((yield* options.processes).map((row) => [row.pid, row]));
    const records = new Map<string, SessionRecord>();
    for (const name of names) {
      const file = path.join(sessionsDir, name);
      const raw = yield* fs.stat(file).pipe(
        Effect.flatMap((info) =>
          info.size > BigInt(RECORD_BYTES_MAX) ? Effect.succeed("") : fs.readFileString(file),
        ),
        Effect.orElseSucceed(() => ""),
      );
      const record = parseRecord(raw);
      if (record === null) continue;
      // A record outlives its process, and its pid may since belong to something else.
      const row = table.get(record.pid);
      if (row === undefined || !CLAUDE_EXECUTABLE.test(row.command.split(" ")[0]!)) {
        continue;
      }
      if (descendsFrom(record.pid, options.ownPid, table)) continue;
      // Two processes can hold one conversation (a tab reopened while the old lingers).
      const seen = records.get(record.id);
      if (seen === undefined || (record.since ?? 0) > (seen.since ?? 0)) {
        records.set(record.id, record);
      }
    }
    if (records.size === 0) return { sessions: [] };
    const now = (yield* Clock.currentTimeMillis) / 1000;
    const stops = yield* finished;
    const shown = [...records.values()]
      .map((record) => ({ record, state: stateOf(record, now, stops) }))
      .toSorted(
        (a, b) => ORDER[a.state] - ORDER[b.state] || (b.record.since ?? 0) - (a.record.since ?? 0),
      )
      .slice(0, TARE_OUTSIDE_SESSIONS_MAX);
    const sessions = yield* Effect.forEach(
      shown,
      ({ record, state }) =>
        Effect.map(lastMessage(record), (said): TareOutsideSession => ({
          id: record.id,
          state,
          name: record.name,
          cwd: record.cwd,
          project: path.basename(record.cwd),
          since: record.since === null ? null : Math.floor(record.since),
          lastMessage: said,
        })),
      { concurrency: 4 },
    );
    return { sessions };
  }).pipe(Effect.withSpan("TareOutsideSessions.list"));

  return TareOutsideSessions.of({ list });
});

export const layer = Layer.effect(
  TareOutsideSessions,
  Effect.gen(function* () {
    const runner = yield* ProcessRunner.make();
    return yield* make({
      claudeHome: yield* TareEngine.tareHome,
      ownPid: process.pid,
      processes: runner
        .run({
          command: "ps",
          args: ["-A", "-ww", "-o", "pid=,ppid=,command="],
          env: { LC_ALL: "C" },
          timeout: "5 seconds",
          maxOutputBytes: 8 * 1024 * 1024,
        })
        .pipe(
          Effect.map((result) => (result.code === 0 ? parseProcessTable(result.stdout) : [])),
          Effect.orElseSucceed((): ProcessRow[] => []),
        ),
    });
  }),
);
