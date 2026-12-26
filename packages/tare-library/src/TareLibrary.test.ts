import * as NodeSqlite from "node:sqlite";

import type { TareLibraryError } from "@t3tools/contracts/tareLibrary";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as TareLibrary from "./TareLibrary.ts";

// Every fixture under test/fixtures was written by the Python tare (generate.py) at this moment.
const PYTHON_NOW_MS = 1797845400250;
const ID = {
  find: "01aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  fold: "02aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  pref: "03aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  merge: "04aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  contest: "05aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  supersede: "06aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  revise: "07aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  rejected: "08aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
};

const fixtures = Effect.gen(function* () {
  const path = yield* Path.Path;
  return path.join(import.meta.dirname, "..", "test", "fixtures");
});

const walk = Effect.fn("test.walk")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const out = new Map<string, string>();
  for (const relative of yield* fs.readDirectory(root, { recursive: true })) {
    const full = path.join(root, relative);
    if ((yield* fs.stat(full)).type === "File") out.set(relative, yield* fs.readFileString(full));
  }
  return out;
});

/** A temp `~/.claude` holding the Python's starting state, with the clock at its moment. */
const pythonHome = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-library-" });
  yield* fs.copy(path.join(yield* fixtures, "before"), home, { overwrite: true });
  const moment = PYTHON_NOW_MS / 1000;
  for (const relative of (yield* walk(home)).keys()) {
    yield* fs.utimes(path.join(home, relative), moment, moment);
  }
  yield* TestClock.setTime(PYTHON_NOW_MS);
  const library = yield* TareLibrary.make({ claudeHome: home });
  return { fs, path, home, library };
});

/** Every file the Python left after the same action, byte for byte, and nothing more. */
const expectSameAsPython = Effect.fn("test.expectSameAsPython")(function* (
  home: string,
  action: string,
) {
  const path = yield* Path.Path;
  const expected = yield* walk(path.join(yield* fixtures, action));
  const actual = yield* walk(home);
  expect([...actual.keys()].toSorted()).toEqual([...expected.keys()].toSorted());
  for (const [relative, text] of expected) {
    expect(actual.get(relative), relative).toBe(text.replaceAll("@HOME@", home));
  }
});

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("TareLibrary writes what the Python tare writes", () => {
  type Library = TareLibrary.TareLibrary["Service"];
  const cases: ReadonlyArray<{
    readonly action: string;
    readonly act: (l: Library) => Effect.Effect<void, TareLibraryError>;
  }> = [
    { action: "confirm-finding", act: (l) => l.confirm("login-shell-finds-old-tare") },
    {
      action: "archive-preference",
      act: (l) => l.archive("use-uv-for-python-never-pip", "moved   to\nrye"),
    },
    { action: "accept-finding", act: (l) => l.keep(ID.find) },
    { action: "accept-preference", act: (l) => l.keep(ID.pref) },
    { action: "accept-merge", act: (l) => l.keep(ID.merge) },
    { action: "accept-contest", act: (l) => l.keep(ID.contest) },
    { action: "accept-supersede", act: (l) => l.keep(ID.supersede) },
    {
      action: "revise-finding",
      act: (l) =>
        l.keepRevised(
          ID.revise,
          "The NVR backup is the  second copy, never the only one.",
          "said it  better",
        ),
    },
    { action: "reject-folded", act: (l) => l.reject(ID.find, "wrong   account") },
  ];
  it.effect.each(cases)("$action", ({ action, act }) =>
    run(
      Effect.gen(function* () {
        const { home, library } = yield* pythonHome;
        yield* act(library);
        yield* expectSameAsPython(home, action);
      }),
    ),
  );
});

describe("TareLibrary reads what the Python tare wrote", () => {
  it.effect("lists findings, preferences and pending cards as the Python does", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, library } = yield* pythonHome;
        const python = JSON.parse(
          yield* fs.readFileString(path.join(yield* fixtures, "expected.json")),
        ) as {
          pending: Array<{ id: string; kind: string; text: string; also: string[] }>;
          findings: Array<{
            name: string;
            scope: string;
            summary: string;
            projects: string[];
            review: string;
          }>;
          preferences: Array<{
            name: string;
            summary: string;
            applies_when: string[];
            review: string;
          }>;
        };
        const memory = yield* library.listMemory;
        expect(
          memory.proposals.map((p) => ({
            id: p.id,
            kind: p.kind,
            text: p.text,
            also: p.also.map((a) => a.id),
          })),
        ).toEqual(python.pending);
        const findings = memory.entries.filter((e) => e.kind === "finding");
        expect(
          findings.map((f) => ({
            name: f.name,
            scope: f.scope,
            summary: f.summary,
            projects: f.projects,
            review: f.reviewBy,
          })),
        ).toEqual(
          python.findings.map(({ name, scope, summary, projects, review }) => ({
            name,
            scope,
            summary,
            projects,
            review,
          })),
        );
        const preferences = memory.entries.filter((e) => e.kind === "preference");
        expect(
          preferences.map((p) => ({
            name: p.name,
            summary: p.summary,
            applies_when: p.appliesWhen,
            review: p.reviewBy,
          })),
        ).toEqual(
          python.preferences.map(({ name, summary, applies_when, review }) => ({
            name,
            summary,
            applies_when,
            review,
          })),
        );

        const overdue = findings.find((f) => f.name === "login-shell-finds-old-tare");
        expect(overdue?.due).toBe(true);
        expect(overdue?.evidence).toBe("it’s still running the old version, which tare is that?");
        expect(overdue?.commit).toBe("641da54");
      }),
    ),
  );

  it.effect("shows the developer's quote for a preference kept from a proposal", () =>
    run(
      Effect.gen(function* () {
        const { library } = yield* pythonHome;
        yield* library.keep(ID.pref);
        const memory = yield* library.listMemory;
        const kept = memory.entries.find(
          (e) => e.name === "websites-are-built-with-sst-and-deployed-to-aws",
        );
        expect(kept?.evidence).toBe("I always want SST on AWS for sites");
        expect(kept?.appliesWhen).toEqual(["website", "landing page"]);
        expect(kept?.savedOn).toMatch(/^2026-12-\d{2}$/);
        expect(memory.proposals.map((p) => p.id)).not.toContain(ID.pref);
      }),
    ),
  );

  it.effect("refuses what the Python refuses, and changes nothing", () =>
    run(
      Effect.gen(function* () {
        const { home, library } = yield* pythonHome;
        expect((yield* Effect.flip(library.keep(ID.rejected))).reason).toBe("decided");
        expect((yield* Effect.flip(library.keep(ID.fold))).reason).toBe("decided");
        expect((yield* Effect.flip(library.reject(ID.pref, "  "))).reason).toBe("invalid");
        expect(
          (yield* Effect.flip(library.archive("use-uv-for-python-never-pip", " "))).reason,
        ).toBe("invalid");
        expect((yield* Effect.flip(library.confirm("../settings"))).reason).toBe("invalid");
        expect((yield* Effect.flip(library.confirm("no-such-thing"))).reason).toBe("not-found");
        expect((yield* Effect.flip(library.keep("ffff"))).reason).toBe("not-found");
        yield* expectSameAsPython(home, "before");
      }),
    ),
  );
});

describe("TareLibrary skills", () => {
  it.effect("lists live, plugin, shelved and drafted capabilities with tare's use counts", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-skills-" });
        const write = (relative: string, text: string) =>
          fs
            .makeDirectory(path.dirname(path.join(home, relative)), { recursive: true })
            .pipe(Effect.andThen(fs.writeFileString(path.join(home, relative), text)));
        yield* write(
          "skills/debugging/SKILL.md",
          "---\nname: debugging\ndescription: >\n  Find the bug\n  first.\n---\n\nBody\n",
        );
        yield* write(
          "agents/reviewer.md",
          "---\nname: code-reviewer\ndescription: Reviews code\n---\n",
        );
        const plugin = path.join(home, "plugins", "cache", "market", "kit", "1.0.0");
        yield* write(
          "plugins/cache/market/kit/1.0.0/skills/engineering/review/SKILL.md",
          "---\nname: review\ndescription: Review a branch\n---\n",
        );
        yield* write(
          "plugins/cache/market/off/1.0.0/skills/x/SKILL.md",
          "---\nname: x\ndescription: Off\n---\n",
        );
        yield* write(
          "plugins/installed_plugins.json",
          JSON.stringify({
            version: 2,
            plugins: {
              "kit@market": [{ installPath: plugin }],
              "off@market": [
                { installPath: path.join(home, "plugins", "cache", "market", "off", "1.0.0") },
              ],
            },
          }),
        );
        yield* write(
          "settings.json",
          JSON.stringify({ enabledPlugins: { "kit@market": true, "off@market": false } }),
        );
        yield* write(
          "vault/manifest.json",
          JSON.stringify({ skills: { old: { restored: false } }, agents: {} }),
        );
        yield* write(
          "vault/skills/old/SKILL.md",
          "---\nname: old\ndescription: Shelved one\n---\n",
        );
        yield* write(
          "tare/skill-drafts/release-ios/SKILL.md",
          "---\nname: release-ios\ndescription: Ship to TestFlight\n---\n\n_Drafted by tare from 2 sessions (tare). Review before accepting._\n",
        );

        const db = new NodeSqlite.DatabaseSync(path.join(home, "tare.db"));
        db.exec(
          "CREATE TABLE usage (node_id TEXT PRIMARY KEY, invocations INTEGER, sessions INTEGER, last_used TEXT);" +
            "CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, kind TEXT NOT NULL, node_id TEXT, payload TEXT);",
        );
        // The capability store makes both tables empty: use is unknown until a pass mines it.
        expect((yield* (yield* TareLibrary.make({ claudeHome: home })).listSkills).indexed).toBe(
          false,
        );
        db.exec(
          "INSERT INTO usage VALUES ('skill:kit@market:review', 7, 3, '2026-12-19T14:41:14Z');",
        );
        const insert = db.prepare(
          "INSERT INTO events (ts, kind, node_id, payload) VALUES (?, ?, ?, ?)",
        );
        for (const minute of ["10", "20", "30"]) {
          insert.run(
            `2026-12-01T09:${minute}:00+00:00`,
            "lookup",
            "skill:debugging",
            '{"project": "-a"}',
          );
        }
        insert.run(
          "2026-12-01T09:12:00+00:00",
          "invocation",
          "skill:debugging",
          '{"project": "-b"}',
        );
        db.close();

        const library = yield* TareLibrary.make({ claudeHome: home });
        const { skills, indexed } = yield* library.listSkills;
        expect(indexed).toBe(true);
        const byName = new Map(skills.map((s) => [s.name, s]));
        expect(byName.get("debugging")).toMatchObject({
          state: "live",
          description: "Find the bug first.",
          offered: 3,
          usedAfterOffer: 0,
          needsFix: true,
        });
        expect(byName.get("code-reviewer")).toMatchObject({ kind: "agent", state: "live" });
        expect(byName.get("kit:review")).toMatchObject({
          origin: "plugin",
          state: "live",
          invocations: 7,
        });
        expect(byName.get("off:x")?.state).toBe("shelved");
        expect(byName.get("old")?.state).toBe("shelved");
        expect(byName.get("release-ios")).toMatchObject({ state: "draft", draftedByTare: true });
      }),
    ),
  );

  it.effect("gives a skill's newest runs with the folder each session ran in", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "tare-skill-runs-" });
        expect(
          yield* (yield* TareLibrary.make({ claudeHome: home })).skillRuns("skill:debugging"),
        ).toEqual({ runs: [] });

        yield* fs.makeDirectory(path.join(home, "projects", "-Users-me-code-my-app"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          path.join(home, "projects", "-Users-me-code-my-app", "s1.jsonl"),
          `${JSON.stringify({ type: "summary" })}\n${JSON.stringify({ type: "user", cwd: "/Users/me/code/my.app" })}\n`,
        );
        const db = new NodeSqlite.DatabaseSync(path.join(home, "tare.db"));
        db.exec(
          "CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, kind TEXT NOT NULL, node_id TEXT, payload TEXT);",
        );
        const insert = db.prepare(
          "INSERT INTO events (ts, kind, node_id, payload) VALUES (?, ?, ?, ?)",
        );
        const mine = '{"name": "debugging", "project": "-Users-me-code-my-app", "session": "s1"}';
        for (let day = 1; day <= 6; day++) {
          insert.run(`2026-12-0${day}T09:00:00.000Z`, "invocation", "skill:debugging", mine);
        }
        insert.run(
          "2026-12-09T09:00:00.000Z",
          "invocation",
          "skill:debugging",
          '{"name": "debugging", "project": "-gone", "session": "s2"}',
        );
        insert.run("", "invocation", "skill:debugging", mine);
        insert.run("2026-12-10T09:00:00.000Z", "lookup", "skill:debugging", '{"project": "-a"}');
        insert.run("2026-12-11T09:00:00.000Z", "invocation", "skill:other", mine);
        db.close();

        const library = yield* TareLibrary.make({ claudeHome: home });
        expect(yield* library.skillRuns("skill:debugging")).toEqual({
          runs: [
            // Its transcript is gone, so Claude Code's own name for the folder stands in.
            { at: "2026-12-09T09:00:00.000Z", project: "-gone" },
            { at: "2026-12-06T09:00:00.000Z", project: "my.app" },
            { at: "2026-12-05T09:00:00.000Z", project: "my.app" },
            { at: "2026-12-04T09:00:00.000Z", project: "my.app" },
            { at: "2026-12-03T09:00:00.000Z", project: "my.app" },
          ],
        });
      }),
    ),
  );
});

describe("TareLibrary links between findings", () => {
  const body = (name: string, text: string) =>
    `---\nname: ${name}\ntype: finding\nscope: project\ntools: [stripe]\nprojects: [billing]\nconfidence: verified\nsuperseded_by: null\ntags: []\n---\n\n${text}\n`;
  const VOID = "stripe-finalised-invoice-is-immutable";
  const LINES = "stripe-invoice-lines-come-back-reversed";

  const linkedHome = Effect.gen(function* () {
    const made = yield* pythonHome;
    const dir = made.path.join(made.home, "brain", "findings");
    yield* made.fs.writeFileString(
      made.path.join(dir, `${VOID}.md`),
      body(VOID, "A finalised Stripe invoice cannot be edited: void it and issue a new one."),
    );
    yield* made.fs.writeFileString(
      made.path.join(dir, `${LINES}.md`),
      body(LINES, "Stripe returns invoice lines newest first, so the first line is last."),
    );
    const cards = made.library.listMemory.pipe(
      Effect.map((list) => list.proposals.filter((proposal) => proposal.kind === "link")),
    );
    const entry = (name: string) =>
      made.library.listMemory.pipe(
        Effect.map((list) => list.entries.find((candidate) => candidate.name === name)!),
      );
    return { ...made, dir, cards, entry };
  });

  it.effect("suggests a link as a card and writes it only when the developer keeps it", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, dir, library, cards, entry } = yield* linkedHome;
        const [card, ...others] = yield* cards;
        expect(others).toEqual([]);
        expect(card).toMatchObject({
          target: VOID,
          text: LINES,
          by: "tare",
          projects: ["billing"],
        });
        expect((yield* entry(VOID)).links).toEqual([]);

        yield* library.keep(card!.id);
        const written = yield* fs.readFileString(path.join(dir, `${VOID}.md`));
        expect(written.endsWith(`void it and issue a new one.\n\nSee also [[${LINES}]]\n`)).toBe(
          true,
        );
        expect((yield* entry(VOID)).links).toEqual([LINES]);
        expect((yield* entry(LINES)).backlinks).toEqual([VOID]);
        expect(yield* cards).toEqual([]);

        // Taken out by hand in the file: it was decided once, so it is not suggested again.
        yield* fs.writeFileString(
          path.join(dir, `${VOID}.md`),
          written.replace(/\n\nSee also.*\n$/, "\n"),
        );
        expect((yield* entry(LINES)).backlinks).toEqual([]);
        expect(yield* cards).toEqual([]);
      }),
    ),
  );

  it.effect("never suggests a rejected link again, and leaves the proposals journal alone", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, home, dir, library, cards } = yield* linkedHome;
        const journal = path.join(home, "brain", "proposals.jsonl");
        const before = yield* fs.readFileString(journal);
        const [card] = yield* cards;
        yield* library.reject(card!.id, "different problems");
        expect(yield* cards).toEqual([]);
        expect(yield* fs.readFileString(path.join(dir, `${VOID}.md`))).not.toContain("[[");
        expect(yield* fs.readFileString(journal)).toBe(before);
        expect((yield* Effect.flip(library.keep(card!.id))).reason).toBe("not-found");
      }),
    ),
  );

  it.effect("links and unlinks two findings by hand, and leaves a sentence's link alone", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, dir, library, cards, entry } = yield* linkedHome;
        yield* library.link({ from: VOID, to: LINES });
        yield* library.link({ from: VOID, to: LINES });
        expect(yield* fs.readFileString(path.join(dir, `${VOID}.md`))).toMatch(
          new RegExp(`issue a new one\\.\\n\\nSee also \\[\\[${LINES}\\]\\]\\n$`),
        );
        expect((yield* entry(LINES)).backlinks).toEqual([VOID]);
        // Linked by hand is decided too, so tare stops suggesting the pair.
        expect(yield* cards).toEqual([]);

        yield* library.unlink({ from: VOID, to: LINES });
        expect((yield* entry(VOID)).links).toEqual([]);
        expect(yield* cards).toEqual([]);

        const flip = (effect: Effect.Effect<void, { readonly reason: string }>) =>
          Effect.flip(effect).pipe(Effect.map((error) => error.reason));
        expect(yield* flip(library.link({ from: VOID, to: VOID }))).toBe("invalid");
        expect(yield* flip(library.link({ from: VOID, to: "no-such-finding" }))).toBe("not-found");
        expect(yield* flip(library.link({ from: "../escape", to: LINES }))).toBe("invalid");
        expect(yield* flip(library.unlink({ from: VOID, to: LINES }))).toBe("not-found");

        const inSentence = path.join(dir, `${LINES}.md`);
        const text = body(LINES, `Newest first, unlike [[${VOID}]] would suggest.`);
        yield* fs.writeFileString(inSentence, text);
        expect(yield* flip(library.unlink({ from: LINES, to: VOID }))).toBe("conflict");
        expect(yield* fs.readFileString(inSentence)).toBe(text);
      }),
    ),
  );
});
