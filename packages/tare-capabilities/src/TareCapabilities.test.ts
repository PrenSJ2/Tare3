import { TARE_PROMPT_SIGNATURES } from "@t3tools/tare-library/promptSignatures";
import * as TareLibrary from "@t3tools/tare-library/TareLibrary";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { TestClock } from "effect/testing";

import * as Store from "./store.ts";
import * as Tag from "./tag.ts";
import * as TareCapabilities from "./TareCapabilities.ts";
import { capability, link, run, stashSkill, tempHome, write } from "./testing.ts";

type Row = Record<string, unknown>;

/** `test/fixtures/golden.json`: a `~/.claude` and what the Python tare made of it (`generate.py`). */
interface Golden {
  readonly home: {
    readonly files: Record<string, string>;
    readonly bytes: Record<string, string>;
    readonly links: ReadonlyArray<readonly [link: string, target: string]>;
  };
  readonly replies: Record<string, string>;
  readonly edges: ReadonlyArray<readonly [src: string, dst: string, type: string]>;
  readonly tagPrompt: string;
  readonly ownPromptSignatures: ReadonlyArray<string>;
  readonly nowMs: number;
  readonly cwd: string;
  readonly expected: {
    readonly schema: {
      readonly columns: Record<string, ReadonlyArray<ReadonlyArray<unknown>>>;
      readonly objects: ReadonlyArray<ReadonlyArray<unknown>>;
      readonly shadow: ReadonlyArray<string>;
    };
    readonly scanned: {
      readonly vaulted: number;
      readonly user: number;
      readonly agents: number;
      readonly plugin: number;
    };
    readonly mined: Row;
    readonly tagged: Row;
    readonly indexed: number;
    readonly nodes: ReadonlyArray<Row>;
    readonly usage: ReadonlyArray<Row>;
    readonly events: ReadonlyArray<Row>;
    readonly tagCache: ReadonlyArray<Row>;
    readonly lookups: ReadonlyArray<{
      readonly query: string;
      readonly results: ReadonlyArray<Row & { readonly score: number }>;
    }>;
  };
}

const parseGolden = (text: string) => JSON.parse(text) as Golden;

const goldenHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const golden = parseGolden(
    yield* fs.readFileString(
      path.join(import.meta.dirname, "..", "test", "fixtures", "golden.json"),
    ),
  );
  const home = yield* tempHome;
  for (const [relative, text] of Object.entries(golden.home.files)) {
    yield* write(home, relative, text);
  }
  for (const [relative, hex] of Object.entries(golden.home.bytes)) {
    yield* fs.makeDirectory(path.dirname(path.join(home, relative)), { recursive: true });
    yield* fs.writeFile(path.join(home, relative), Uint8Array.fromHex(hex));
  }
  for (const [relative, target] of golden.home.links) {
    yield* link(home, relative, target.replaceAll("<home>", home));
  }
  yield* write(home, "vault/.git", "gitdir: elsewhere\n");
  return { golden, home };
});

const select = (db: Store.Store, sql: string) =>
  db
    .prepare(sql)
    .all()
    .map((row) => ({ ...row }));

/** The fixture's `<home>` in place of this run's temp folder, wherever a row mentions it. */
const portable = <A>(home: string, value: A) =>
  JSON.parse(JSON.stringify(value).replaceAll(JSON.stringify(home).slice(1, -1), "<home>")) as A;

/** The model's answer for the capability a tagging prompt names, as the fixture recorded it. */
const replyFrom =
  (replies: Record<string, string>) =>
  (prompt: string): Effect.Effect<Option.Option<unknown>> => {
    const name = /^Capability name: (.*)$/m.exec(prompt)?.[1] ?? "";
    return Effect.succeed(Option.fromNullishOr(replies[name]));
  };

const use = (skill: string, timestamp: string) =>
  JSON.stringify({
    type: "assistant",
    timestamp,
    message: { content: [{ type: "tool_use", name: "Skill", input: { skill } }] },
  });

const TABLES = ["nodes", "edges", "usage", "events", "tag_cache", "nodes_fts"];

describe("TareCapabilities builds what the Python tare builds", () => {
  it.effect("the same database, row for row, from the same home", () =>
    run(
      Effect.gen(function* () {
        const { golden, home } = yield* goldenHome;
        const { expected } = golden;
        yield* TestClock.setTime(golden.nowMs);
        const capabilities = yield* TareCapabilities.make({ claudeHome: home });
        // Mining tells tare's own model calls from the developer's work by these exact lines.
        expect(Tag.tagPrompt("alpha", "Deploys {things}.\nTwice.")).toBe(golden.tagPrompt);
        expect(TARE_PROMPT_SIGNATURES).toEqual(
          expect.arrayContaining([...golden.ownPromptSignatures]),
        );

        const built = yield* capabilities.rebuild({ ask: replyFrom(golden.replies) });
        expect(built.scanned).toEqual({
          skills: expected.scanned.user + expected.scanned.plugin,
          pluginSkills: expected.scanned.plugin,
          agents: expected.scanned.agents,
          vaulted: expected.scanned.vaulted,
        });
        expect(built.mined).toEqual(expected.mined);
        expect(built.tagged).toEqual(expected.tagged);
        expect(built.indexed).toBe(expected.indexed);

        const db = yield* Store.open(home);
        const insertEdge = db.prepare("INSERT INTO edges (src, dst, type) VALUES (?, ?, ?)");
        for (const edge of golden.edges) insertEdge.run(...edge);

        for (const { query, results } of expected.lookups) {
          const found = yield* capabilities.lookup({ query, cwd: golden.cwd });
          expect(
            found.map(({ score: _, ...rest }) => rest),
            query,
          ).toEqual(results.map(({ score: _, ...rest }) => rest));
          found.forEach((result, index) =>
            expect(result.score, query).toBeCloseTo(results[index]!.score, 9),
          );
        }

        expect({
          columns: Object.fromEntries(
            TABLES.map((table) => [
              table,
              select(db, `PRAGMA table_info(${table})`).map((column) => Object.values(column)),
            ]),
          ),
          objects: select(
            db,
            "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'nodes_fts_%' ORDER BY name",
          ).map((object) => Object.values(object)),
          shadow: select(
            db,
            "SELECT name FROM sqlite_master WHERE name LIKE 'nodes_fts_%' ORDER BY name",
          ).map((object) => object.name),
        }).toEqual(expected.schema);
        expect(portable(home, select(db, "SELECT * FROM nodes ORDER BY rowid"))).toEqual(
          expected.nodes,
        );
        expect(select(db, "SELECT * FROM usage ORDER BY node_id")).toEqual(expected.usage);
        expect(select(db, "SELECT * FROM tag_cache ORDER BY content_hash")).toEqual(
          expected.tagCache,
        );
        const events = select(db, "SELECT ts, kind, node_id, payload FROM events ORDER BY id");
        expect(events[0]?.payload).toBe(
          '{"name": "alpha", "project": "-Users-me-Code-acme", "session": "11111111-aaaa"}',
        );
        // The port adds the session to an invocation; the Python's payload stops at the project.
        expect(
          events.map((event) =>
            event.kind === "invocation"
              ? { ...event, payload: String(event.payload).replace(/, "session": "[^"]*"}$/, "}") }
              : event,
          ),
        ).toEqual(expected.events);

        const again = yield* capabilities.rebuild({ ask: replyFrom(golden.replies) });
        expect(again.tagged).toEqual({
          tagged: 0,
          cached: Number(expected.tagged.tagged),
          failed: expected.tagged.failed,
        });
        expect(portable(home, select(db, "SELECT * FROM nodes ORDER BY rowid"))).toEqual(
          expected.nodes,
        );
      }),
    ),
  );

  it.effect("a database the Skills page reads use counts from", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* write(home, "skills/alpha/SKILL.md", capability("alpha", "Deploys the site."));
        yield* write(home, "skills/shelved/SKILL.md", capability("shelved-declared"));
        yield* stashSkill(home, "shelved");
        yield* write(
          home,
          "projects/-Users-me-Code-acme/5e55.jsonl",
          [
            use("alpha", "2026-12-21T09:40:00.000Z"),
            use("alpha", "2026-12-22T09:40:00.000Z"),
            use("shelved-declared", "2026-12-01T00:00:00.000Z"),
          ].join("\n"),
        );
        yield* TestClock.setTime(Date.UTC(2026, 11, 21, 9, 30));
        const capabilities = yield* TareCapabilities.make({ claudeHome: home });
        yield* capabilities.rebuild();
        yield* capabilities.lookup({ query: "deploy the site", cwd: "/Users/me/Code/acme" });

        const library = yield* TareLibrary.make({ claudeHome: home });
        const { skills, indexed } = yield* library.listSkills;
        expect(indexed).toBe(true);
        expect(skills.find((skill) => skill.id === "skill:alpha")).toMatchObject({
          invocations: 2,
          lastUsed: "2026-12-22T09:40:00.000Z",
          offered: 1,
          usedAfterOffer: 1,
        });
        expect(skills.find((skill) => skill.id === "skill:shelved-declared")).toMatchObject({
          state: "shelved",
          invocations: 1,
        });
      }),
    ),
  );
});
