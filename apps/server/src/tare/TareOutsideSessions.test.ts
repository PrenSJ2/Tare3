import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { utcIsoSeconds } from "@t3tools/tare-library/format";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as TareOutsideSessions from "./TareOutsideSessions.ts";

const NOW = Date.parse("2026-12-29T12:00:00Z");
const SERVER_PID = 500;

/** A record as Claude Code writes it, with the keys the reader does not use left in. */
const record = (fields: {
  readonly pid: number;
  readonly sessionId: string;
  readonly status: string;
  readonly cwd?: string;
  readonly name?: string;
  readonly kind?: string;
  readonly quietMs?: number;
  readonly prompted?: boolean;
}) =>
  JSON.stringify({
    pid: fields.pid,
    sessionId: fields.sessionId,
    cwd: fields.cwd ?? "/home/user/code/app",
    startedAt: NOW - 3_600_000,
    procStart: "Tue Dec 29 11:00:00 2026",
    version: "2.1.355",
    peerProtocol: 1,
    kind: fields.kind ?? "interactive",
    entrypoint: "cli",
    pidDomain: "darwin",
    ...(fields.name === undefined ? {} : { name: fields.name, nameSource: "auto" }),
    status: fields.status,
    updatedAt: NOW - (fields.quietMs ?? 60_000),
    statusUpdatedAt: NOW - (fields.quietMs ?? 60_000),
    ...(fields.prompted === false ? {} : { promptedAt: NOW - 600_000 }),
  });

const claude = (pid: number, ppid = 1): TareOutsideSessions.ProcessRow => ({
  pid,
  ppid,
  command: "claude --resume",
});

const home = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "tare-outside-" });
  yield* fs.makeDirectory(path.join(dir, "sessions"), { recursive: true });
  return {
    dir,
    write: (name: string, text: string) =>
      fs.writeFileString(path.join(dir, "sessions", name), text),
    transcript: (cwd: string, sessionId: string, lines: ReadonlyArray<unknown>) =>
      Effect.gen(function* () {
        const folder = path.join(dir, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(
          path.join(folder, `${sessionId}.jsonl`),
          lines.map((line) => JSON.stringify(line)).join("\n"),
        );
      }),
    decisions: (lines: ReadonlyArray<unknown>) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(path.join(dir, "swarm"), { recursive: true });
        yield* fs.writeFileString(
          path.join(dir, "swarm", "supervisor.jsonl"),
          lines.map((line) => JSON.stringify(line)).join("\n"),
        );
      }),
  };
});

const listed = (dir: string, processes: ReadonlyArray<TareOutsideSessions.ProcessRow>) =>
  TareOutsideSessions.make({
    claudeHome: dir,
    processes: Effect.succeed(processes),
    ownPid: SERVER_PID,
  }).pipe(
    Effect.flatMap((service) => service.list),
    Effect.map((list) => list.sessions),
  );

const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  TestClock.setTime(NOW).pipe(Effect.andThen(effect));

describe("TareOutsideSessions", () => {
  it.effect("lists live interactive sessions, waiting first, with what each last said", () =>
    run(
      Effect.gen(function* () {
        const files = yield* home;
        yield* files.write(
          "101.json",
          record({ pid: 101, sessionId: "busy-1", status: "busy", name: "Fix the build" }),
        );
        yield* files.write(
          "102.json",
          record({ pid: 102, sessionId: "asks-1", status: "idle", cwd: "/home/user/code/shop" }),
        );
        yield* files.write("103.json", record({ pid: 103, sessionId: "shell-1", status: "shell" }));
        yield* files.transcript("/home/user/code/shop", "asks-1", [
          { type: "user", message: { content: "Tidy the cart" } },
          { type: "assistant", message: { content: [{ type: "text", text: "Earlier words." }] } },
          {
            type: "assistant",
            isSidechain: true,
            message: { content: [{ type: "text", text: "A subagent's words." }] },
          },
          {
            type: "assistant",
            message: { content: [{ type: "text", text: "Which cart do you mean?" }] },
          },
        ]);

        const sessions = yield* listed(files.dir, [claude(101), claude(102), claude(103)]);
        expect(sessions.map((session) => [session.id, session.state])).toEqual([
          ["asks-1", "waiting"],
          ["busy-1", "working"],
          ["shell-1", "working"],
        ]);
        expect(sessions[0]).toEqual({
          id: "asks-1",
          state: "waiting",
          name: "",
          cwd: "/home/user/code/shop",
          project: "shop",
          since: (NOW - 60_000) / 1000,
          lastMessage: "Which cart do you mean?",
        });
        expect(sessions[1]).toMatchObject({ name: "Fix the build", lastMessage: "" });
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves out what is not a hand-started session that is still running", () =>
    run(
      Effect.gen(function* () {
        const files = yield* home;
        yield* files.write("201.json", record({ pid: 201, sessionId: "gone", status: "idle" }));
        yield* files.write("202.json", record({ pid: 202, sessionId: "reused", status: "idle" }));
        yield* files.write(
          "203.json",
          record({ pid: 203, sessionId: "sdk", status: "busy", kind: "sdk" }),
        );
        yield* files.write("204.json", record({ pid: 204, sessionId: "ours", status: "busy" }));
        yield* files.write("205.json", "{ not json");
        yield* files.write("206.json", JSON.stringify({ pid: "206", sessionId: 7 }));
        yield* files.write("207.json", JSON.stringify([1, 2]));
        yield* files.write(
          "208.json",
          JSON.stringify({
            ...JSON.parse(record({ pid: 208, sessionId: "huge", status: "busy" })),
            pad: "x".repeat(70_000),
          }),
        );
        yield* files.write("209.abcdef.key", JSON.stringify({ peerToken: "not-read" }));
        yield* files.write("210.json", record({ pid: 210, sessionId: "kept", status: "busy" }));

        const sessions = yield* listed(files.dir, [
          { pid: 202, ppid: 1, command: "/usr/bin/vim notes.txt" },
          claude(203),
          { pid: SERVER_PID, ppid: 1, command: "node server.mjs" },
          { pid: 600, ppid: SERVER_PID, command: "node provider-host.mjs" },
          claude(204, 600),
          claude(208),
          claude(210),
        ]);
        expect(sessions.map((session) => session.id)).toEqual(["kept"]);
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("calls an idle session waiting only while the next move is the developer's", () =>
    run(
      Effect.gen(function* () {
        const files = yield* home;
        yield* files.write("301.json", record({ pid: 301, sessionId: "asks", status: "idle" }));
        yield* files.write(
          "302.json",
          record({ pid: 302, sessionId: "stale", status: "idle", quietMs: 25 * 3_600_000 }),
        );
        yield* files.write(
          "303.json",
          record({ pid: 303, sessionId: "fresh", status: "idle", prompted: false }),
        );
        yield* files.write("304.json", record({ pid: 304, sessionId: "done", status: "idle" }));
        yield* files.write("305.json", record({ pid: 305, sessionId: "resumed", status: "idle" }));
        const at = (msAgo: number) => utcIsoSeconds(NOW - msAgo);
        yield* files.decisions([
          { at: at(90_000), session: "done", event: "stop", why: "finished", level: "medium" },
          {
            at: at(7_200_000),
            session: "asks",
            event: "stop",
            why: "an older stop",
            level: "medium",
          },
          { at: at(90_000), session: "resumed", event: "stop", level: "medium" },
          { at: at(80_000), session: "resumed", event: "handback", level: "medium" },
          "not an entry",
        ]);

        const sessions = yield* listed(
          files.dir,
          [301, 302, 303, 304, 305].map((pid) => claude(pid)),
        );
        expect(Object.fromEntries(sessions.map((session) => [session.id, session.state]))).toEqual({
          asks: "waiting",
          resumed: "waiting",
          stale: "idle",
          fresh: "idle",
          done: "idle",
        });
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("lists one entry per conversation and nothing without a home or a process table", () =>
    run(
      Effect.gen(function* () {
        const files = yield* home;
        yield* files.write(
          "401.json",
          record({ pid: 401, sessionId: "twice", status: "idle", quietMs: 600_000 }),
        );
        yield* files.write("402.json", record({ pid: 402, sessionId: "twice", status: "busy" }));
        yield* files.transcript("/home/user/code/app", "twice", [
          { type: "assistant", message: { content: [{ type: "text", text: "y".repeat(900) }] } },
        ]);

        const sessions = yield* listed(files.dir, [claude(401), claude(402)]);
        expect(sessions.map((session) => [session.id, session.state])).toEqual([
          ["twice", "working"],
        ]);
        expect(sessions[0]?.lastMessage).toBe(`…${"y".repeat(600)}`);
        expect(yield* listed(files.dir, [])).toEqual([]);
        expect(yield* listed(`${files.dir}/missing`, [claude(401)])).toEqual([]);
      }),
    ).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it("reads pids, parents and argv out of `ps`", () => {
    expect(
      TareOutsideSessions.parseProcessTable(
        "    1     0 /sbin/launchd\n  812   640 claude --resume abc\nnot a row\n",
      ),
    ).toEqual([
      { pid: 1, ppid: 0, command: "/sbin/launchd" },
      { pid: 812, ppid: 640, command: "claude --resume abc" },
    ]);
  });
});
