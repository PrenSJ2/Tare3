import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as Mine from "./mine.ts";
import * as Store from "./store.ts";
import { run, tempHome, write } from "./testing.ts";

const skillUse = (name: string, ts = "2026-08-18T10:00:00Z") =>
  JSON.stringify({
    type: "assistant",
    timestamp: ts,
    message: { content: [{ type: "tool_use", name: "Skill", input: { skill: name } }] },
  });

const events = (db: Store.Store) =>
  db
    .prepare("SELECT kind, node_id, payload FROM events ORDER BY id")
    .all()
    .map((row) => ({ ...row }));

describe("mine", () => {
  it.effect("counts a subagent's transcript toward its session and its project", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome;
        const db = yield* Store.open(home);
        db.exec("INSERT INTO nodes (id, kind, name) VALUES ('skill:alpha', 'skill', 'alpha')");
        const project = "projects/-Users-me-Code-acme";
        yield* write(home, `${project}/5e55.jsonl`, `${skillUse("alpha")}\n`);
        yield* write(
          home,
          `${project}/5e55/subagents/agent-a1.jsonl`,
          `${skillUse("alpha", "2026-08-19T10:00:00Z")}\n`,
        );
        yield* write(home, `${project}/0ther.jsonl`, `${skillUse("alpha")}\n`);

        const result = yield* Mine.mine(db, home);

        expect(result).toMatchObject({ transcripts: 3, invocations: 3, unmatched: 0 });
        expect({ ...db.prepare("SELECT * FROM usage").get() }).toEqual({
          node_id: "skill:alpha",
          invocations: 3,
          sessions: 2,
          last_used: "2026-08-19T10:00:00Z",
        });
        expect(events(db)).toEqual([
          {
            kind: "invocation",
            node_id: "skill:alpha",
            payload: '{"name": "alpha", "project": "-Users-me-Code-acme", "session": "0ther"}',
          },
          {
            kind: "invocation",
            node_id: "skill:alpha",
            payload: '{"name": "alpha", "project": "-Users-me-Code-acme", "session": "5e55"}',
          },
          {
            kind: "invocation",
            node_id: "skill:alpha",
            payload: '{"name": "alpha", "project": "-Users-me-Code-acme", "session": "5e55"}',
          },
        ]);
      }),
    ),
  );

  it.effect("rebuilds its own rows and leaves every other event alone", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome;
        const db = yield* Store.open(home);
        db.exec(`
          INSERT INTO nodes (id, kind, name) VALUES ('skill:alpha', 'skill', 'alpha'), ('skill:gamma', 'skill', 'gamma');
          INSERT INTO events (ts, kind, node_id, payload) VALUES ('2026-08-01T00:00:00+00:00', 'lookup', 'skill:alpha', '{"query": "x"}');
        `);
        yield* write(home, "projects/proj1/session1.jsonl", `${skillUse("alpha")}\n`);
        yield* Mine.mine(db, home);
        yield* Mine.mine(db, home);
        expect(events(db).map((event) => event.kind)).toEqual(["lookup", "invocation"]);

        yield* fs.remove(path.join(home, "projects", "proj1", "session1.jsonl"));
        yield* write(home, "projects/proj1/session2.jsonl", `${skillUse("gamma")}\n`);
        // A folder ending in `.jsonl` is listed as a transcript and cannot be read as one.
        yield* fs.makeDirectory(path.join(home, "projects", "proj1", "folder.jsonl"));
        const result = yield* Mine.mine(db, home);

        expect(result).toMatchObject({ transcripts: 2, invocations: 1, unreadable: 1 });
        expect(
          db
            .prepare("SELECT node_id FROM usage")
            .all()
            .map((row) => row.node_id),
        ).toEqual(["skill:gamma"]);
        expect(events(db).map((event) => [event.kind, event.node_id])).toEqual([
          ["lookup", "skill:alpha"],
          ["invocation", "skill:gamma"],
        ]);
      }),
    ),
  );
});
