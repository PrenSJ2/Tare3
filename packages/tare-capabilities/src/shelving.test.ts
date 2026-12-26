import * as NodeSqlite from "node:sqlite";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as Activate from "./activate.ts";
import * as Edges from "./edges.ts";
import * as Scan from "./scan.ts";
import * as Shelve from "./shelve.ts";
import * as Store from "./store.ts";
import * as TareCapabilities from "./TareCapabilities.ts";
import { capability, link, run, tempHome, write } from "./testing.ts";
import * as Vault from "./vault.ts";

type Row = Record<string, unknown>;

interface Step {
  readonly manifest: string;
  readonly commits: ReadonlyArray<string>;
  readonly states: Record<string, string>;
}

/** `test/fixtures/shelving.json`: a home and what the Python tare did to it (`generate_shelving.py`). */
interface Fixture {
  readonly files: Record<string, string>;
  readonly used: ReadonlyArray<
    readonly [id: string, invocations: number, sessions: number, at: string]
  >;
  readonly edges: ReadonlyArray<ReadonlyArray<unknown>>;
  readonly plan: ReadonlyArray<Row>;
  readonly applied: ReadonlyArray<Row>;
  readonly afterShelve: Step;
  readonly restored: Row;
  readonly restoredAgent: Row;
  readonly afterActivate: Step;
  readonly unrestored: Row;
  readonly afterDeactivate: Step;
}

const parseFixture = (text: string) => JSON.parse(text) as Fixture;

const use = (db: Store.Store, id: string, invocations = 3) =>
  db
    .prepare(
      "INSERT OR REPLACE INTO usage (node_id, invocations, sessions, last_used) VALUES (?, ?, 1, '2026-08-01T00:00:00Z')",
    )
    .run(id, invocations);

const routes = (db: Store.Store, src: string, dst: string, type = "routes-to") =>
  db.prepare("INSERT INTO edges (src, dst, type) VALUES (?, ?, ?)").run(src, dst, type);

const node = (db: Store.Store, id: string, origin = "user-authored") =>
  db
    .prepare("INSERT INTO nodes (id, kind, name, origin, state) VALUES (?, ?, ?, ?, 'live')")
    .run(id, id.split(":")[0]!, id.split(":").at(-1)!, origin);

const stateOf = (db: Store.Store, id: string) =>
  db.prepare("SELECT state FROM nodes WHERE id = ?").get(id)?.state;

const vaultStep = Effect.fn("test.vaultStep")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const vault = path.join(home, "vault");
  const log = yield* spawner.string(
    ChildProcess.make("git", ["-C", vault, "log", "--reverse", "--format=%s"]),
  );
  return {
    manifest: yield* fs.readFileString(path.join(vault, "manifest.json")),
    commits: log.split("\n").filter(Boolean),
  };
});

const statesOf = (db: Store.Store) =>
  Object.fromEntries(
    db
      .prepare("SELECT id, state FROM nodes ORDER BY id")
      .all()
      .map((row) => [String(row.id), String(row.state)]),
  );

/** A skill folder's files and their bytes, to show a round trip changed nothing. */
const snapshot = Effect.fn("test.snapshot")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = (yield* fs.readDirectory(folder, { recursive: true })).toSorted();
  const files: Array<readonly [string, string]> = [];
  for (const name of names) {
    const file = path.join(folder, name);
    if ((yield* fs.stat(file)).type === "File") {
      files.push([name, (yield* fs.readFile(file)).toHex()]);
    }
  }
  return files;
});

describe("shelving does what the Python tare does", () => {
  it.effect("plans, shelves, restores and shelves again with the same vault", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const fixture = parseFixture(
          yield* fs.readFileString(
            path.join(import.meta.dirname, "..", "test", "fixtures", "shelving.json"),
          ),
        );
        const home = yield* tempHome;
        for (const [relative, text] of Object.entries(fixture.files)) {
          yield* write(home, relative, text);
        }
        yield* write(home, "skills/cold-one/notes/extra.bin", "\u0000\u00ff kept as is");
        const before = yield* snapshot(path.join(home, "skills", "cold-one"));
        const db = yield* Store.open(home);
        yield* Scan.scan(db, home);
        for (const [id, invocations] of fixture.used) use(db, id, invocations);
        const capabilities = yield* TareCapabilities.make({ claudeHome: home });

        const plan = yield* capabilities.shelvePlan;
        expect(plan.usageEvidence).toBe(true);
        expect(plan.items).toEqual(fixture.plan);
        expect(
          db
            .prepare("SELECT src, dst, type, weight, evidence FROM edges ORDER BY type, src, dst")
            .all()
            .map((row) => Object.values(row)),
        ).toEqual(fixture.edges);
        expect(yield* fs.exists(path.join(home, "vault"))).toBe(false);

        const applied = yield* capabilities.applyShelvePlan({
          ids: fixture.plan.map((entry) => String(entry.id)),
        });
        expect(applied.items).toEqual(fixture.applied);
        expect({ ...(yield* vaultStep(home)), states: statesOf(db) }).toEqual(fixture.afterShelve);
        expect(yield* fs.exists(path.join(home, "skills", "cold-one"))).toBe(false);
        // Shelved, and still what a search for it finds.
        expect(
          (yield* capabilities.lookup({ query: "first case workflow", cwd: home }))[0],
        ).toMatchObject({ name: "cold-one", state: "vaulted" });

        expect(yield* capabilities.activate({ name: "cold-one", cwd: "/work/acme" })).toEqual({
          ...fixture.restored,
          path: path.join(home, "skills", "cold-one", "SKILL.md"),
        });
        expect(
          yield* capabilities.activate({ name: "architect-reviewer", cwd: "/work/acme" }),
        ).toEqual({
          ...fixture.restoredAgent,
          path: path.join(home, "agents", "architect-review.md"),
        });
        expect({ ...(yield* vaultStep(home)), states: statesOf(db) }).toEqual(
          fixture.afterActivate,
        );
        expect(yield* snapshot(path.join(home, "skills", "cold-one"))).toEqual(before);
        expect(
          db
            .prepare("SELECT node_id, payload FROM events WHERE kind = 'activation' ORDER BY id")
            .all()
            .map((row) => ({ ...row })),
        ).toEqual([
          {
            node_id: "skill:cold-one",
            payload: '{"name": "cold-one", "was": "vaulted", "project": "-work-acme"}',
          },
          {
            node_id: "agent:architect-reviewer",
            payload: '{"name": "architect-reviewer", "was": "vaulted", "project": "-work-acme"}',
          },
        ]);

        // A restored capability is the vault's: shelving it again removes the link only.
        expect(yield* capabilities.shelve({ name: "cold-one" })).toEqual(fixture.unrestored);
        expect({ ...(yield* vaultStep(home)), states: statesOf(db) }).toEqual(
          fixture.afterDeactivate,
        );
      }),
    ),
  );
});

describe("the vault never loses or overwrites a capability", () => {
  it.effect("leaves the skill where it was when the manifest cannot be trusted", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome;
        yield* write(home, "skills/alpha/SKILL.md", capability("alpha"));
        yield* Vault.ensureVault(home);
        yield* write(home, "vault/manifest.json", "{ not json");

        const error = yield* Vault.stash(home, path.join(home, "skills", "alpha"), "skills").pipe(
          Effect.flip,
        );
        expect(error.message).toContain(
          `git -C ${path.join(home, "vault")} checkout HEAD -- manifest.json`,
        );
        expect(yield* fs.exists(path.join(home, "skills", "alpha", "SKILL.md"))).toBe(true);
        expect(yield* fs.exists(path.join(home, "vault", "skills", "alpha"))).toBe(false);
      }),
    ),
  );

  it.effect("puts a skill back when the vault cannot commit it, and still shelves the next", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const home = yield* tempHome;
        yield* write(home, "skills/cloned/SKILL.md", capability("cloned"));
        yield* write(home, "skills/plain/SKILL.md", capability("plain"));
        // A repository with no commit is a folder git refuses to add.
        yield* spawner.string(
          ChildProcess.make("git", ["init", path.join(home, "skills", "cloned")]),
        );

        const error = yield* Vault.stash(home, path.join(home, "skills", "cloned"), "skills").pipe(
          Effect.flip,
        );
        expect(error.message).toContain("git add -A failed");
        expect(yield* fs.exists(path.join(home, "skills", "cloned", "SKILL.md"))).toBe(true);
        expect(yield* fs.exists(path.join(home, "vault", "skills", "cloned"))).toBe(false);
        expect((yield* Vault.readManifest(home)).skills).toEqual({});

        yield* Vault.stash(home, path.join(home, "skills", "plain"), "skills");
        expect((yield* vaultStep(home)).commits).toEqual([
          "initialize vault",
          "stash skills/plain",
        ]);
      }),
    ),
  );

  it.effect("refuses to stash over an entry or restore over someone else's capability", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome;
        const live = path.join(home, "skills", "alpha");
        yield* write(home, "skills/alpha/SKILL.md", capability("alpha", "The first one."));
        yield* Vault.stash(home, live, "skills");

        yield* write(home, "skills/alpha/SKILL.md", capability("alpha", "A new one, same name."));
        expect((yield* Vault.stash(home, live, "skills").pipe(Effect.flip)).message).toContain(
          "vault already holds a skills entry named 'alpha'",
        );
        expect((yield* Vault.restore(home, "alpha", "skills").pipe(Effect.flip)).message).toContain(
          "already exists and is not a symlink; refusing to overwrite it",
        );
        expect(yield* fs.readFileString(path.join(live, "SKILL.md"))).toContain("A new one");

        yield* fs.remove(live, { recursive: true });
        yield* write(home, "elsewhere/SKILL.md", capability("alpha", "Someone else's."));
        yield* link(home, "skills/alpha", path.join(home, "elsewhere"));
        expect((yield* Vault.restore(home, "alpha", "skills").pipe(Effect.flip)).message).toContain(
          "refusing to report success over someone else's capability",
        );
        expect(
          (yield* Vault.unrestore(home, "alpha", "skills").pipe(Effect.flip)).message,
        ).toContain("refusing to remove a link unrestore did not create");
        expect(yield* fs.readLink(live)).toBe(path.join(home, "elsewhere"));
        expect((yield* Vault.readManifest(home)).skills).toEqual({ alpha: { restored: false } });
      }),
    ),
  );

  it.effect(
    "finds an entry by the name its file declares, and refuses a name two entries share",
    () =>
      run(
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const home = yield* tempHome;
          yield* write(home, "agents/architect-review.md", capability("architect-reviewer"));
          yield* write(home, "agents/second.md", capability("architect-reviewer"));
          yield* Vault.stash(home, path.join(home, "agents", "architect-review.md"), "agents");

          expect(yield* Vault.resolveName(home, "architect-reviewer", "agents")).toBe(
            "architect-review",
          );
          expect(yield* Vault.resolveName(home, "architect-review", "agents")).toBe(
            "architect-review",
          );
          expect(yield* Vault.resolveName(home, "nobody", "agents")).toBeNull();

          yield* Vault.stash(home, path.join(home, "agents", "second.md"), "agents");
          expect(
            (yield* Vault.resolveName(home, "architect-reviewer", "agents").pipe(Effect.flip))
              .message,
          ).toBe(
            "'architect-reviewer' resolves to more than one vaulted agents entry: ['architect-review', 'second']",
          );
          expect(yield* Vault.isStashed(home, "architect-reviewer", "agents")).toBe(true);
        }),
      ),
  );
});

describe("the shelving guard", () => {
  it.effect("protects what a used capability routes to, and credits the nearest used one", () =>
    run(
      Effect.gen(function* () {
        const db = yield* Store.open(yield* tempHome);
        for (const id of ["a", "b", "c", "d", "e", "loop"]) node(db, `skill:${id}`);
        node(db, "skill:plug@mkt:used", "plugin");
        use(db, "skill:a");
        use(db, "skill:b");
        use(db, "skill:plug@mkt:used");
        routes(db, "skill:a", "skill:a");
        routes(db, "skill:a", "skill:b");
        routes(db, "skill:b", "skill:c");
        routes(db, "skill:c", "skill:loop");
        routes(db, "skill:loop", "skill:c");
        routes(db, "skill:loop", "skill:a");
        routes(db, "skill:plug@mkt:used", "skill:d");
        // Reading alike is not depending on.
        routes(db, "skill:a", "skill:e", "overlaps");

        expect(Object.fromEntries(Shelve.protectedCapabilities(db))).toEqual({
          "skill:c": "skill:b",
          "skill:loop": "skill:b",
          "skill:d": "skill:plug@mkt:used",
        });
      }),
    ),
  );

  it.effect("refuses to apply with nothing recorded as used, and still shows the plan", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome;
        yield* write(home, "skills/alpha/SKILL.md", capability("alpha"));
        const capabilities = yield* TareCapabilities.make({ claudeHome: home });

        const plan = yield* capabilities.shelvePlan;
        expect(plan).toMatchObject({
          usageEvidence: false,
          items: [{ id: "skill:alpha", status: "would-shelve" }],
        });
        const refused = yield* capabilities
          .applyShelvePlan({ ids: ["skill:alpha"] })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("NoUsageEvidenceError");
        expect(yield* fs.exists(path.join(home, "skills", "alpha", "SKILL.md"))).toBe(true);
        expect(yield* fs.exists(path.join(home, "vault"))).toBe(false);
      }),
    ),
  );

  it.effect(
    "shelves only what was approved, carries on past a failure, and moves nothing it should not",
    () =>
      run(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const home = yield* tempHome;
          for (const name of ["approved", "unseen", "gone", "seed"]) {
            yield* write(home, `skills/${name}/SKILL.md`, capability(name));
          }
          yield* write(home, "outside/stray/SKILL.md", capability("stray"));
          const db = yield* Store.open(home);
          yield* Scan.scan(db, home);
          use(db, "skill:seed");
          // What a damaged or foreign graph could say: a live skill of the developer's own, elsewhere.
          db.prepare(
            "INSERT INTO nodes (id, kind, name, path, origin, state) VALUES ('skill:stray', 'skill', 'stray', ?, 'user-authored', 'live')",
          ).run(path.join(home, "outside", "stray", "SKILL.md"));
          yield* fs.remove(path.join(home, "skills", "gone"), { recursive: true });

          const reports = yield* Shelve.apply(
            db,
            home,
            new Set(["skill:approved", "skill:gone", "skill:stray"]),
          );
          expect(reports.map((report) => [report.id, report.status])).toEqual([
            ["skill:approved", "shelved"],
            ["skill:gone", "failed"],
            ["skill:unseen", "skipped"],
            ["skill:stray", "failed"],
          ]);
          expect(reports.find((report) => report.id === "skill:stray")?.error).toContain(
            "is not directly inside",
          );
          expect(yield* fs.exists(path.join(home, "outside", "stray", "SKILL.md"))).toBe(true);
          expect(yield* fs.exists(path.join(home, "skills", "unseen", "SKILL.md"))).toBe(true);
          expect(stateOf(db, "skill:approved")).toBe("vaulted");
          expect(stateOf(db, "skill:gone")).toBe("live");
        }),
      ),
  );
});

describe("shelving and restoring one capability by name", () => {
  it.effect("refuses a pinned skill and a plugin's skill, and says which name is ambiguous", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome;
        yield* write(home, "skills/tare/SKILL.md", capability("tare"));
        yield* write(home, "skills/review/SKILL.md", capability("review"));
        yield* write(home, "agents/review.md", capability("review"));
        yield* write(
          home,
          "plugins/cache/mkt/plug/1.0.0/skills/inner/SKILL.md",
          capability("inner"),
        );
        const capabilities = yield* TareCapabilities.make({ claudeHome: home });

        expect(yield* capabilities.shelve({ name: "tare" })).toMatchObject({
          ok: false,
          message: "skill:tare is pinned and is never shelved",
        });
        expect(yield* capabilities.shelve({ name: "skill:plug@mkt:inner" })).toMatchObject({
          ok: false,
          action: "none",
        });
        expect((yield* capabilities.shelve({ name: "review" }).pipe(Effect.flip)).message).toBe(
          "'review' matches more than one capability: agent:review (state=live), skill:review (state=live); retry with a specific id",
        );
        expect(yield* fs.exists(path.join(home, "vault"))).toBe(false);

        expect(yield* capabilities.shelve({ name: "agent:review" })).toEqual({
          ok: true,
          action: "stash",
          id: "agent:review",
          message: "shelved agent:review",
        });
        expect(yield* fs.exists(path.join(home, "agents", "review.md"))).toBe(false);
        expect(yield* fs.exists(path.join(home, "skills", "review", "SKILL.md"))).toBe(true);
        expect(yield* capabilities.activate({ name: "nothing-like-it", cwd: home })).toEqual({
          ok: false,
          action: "none",
          id: "nothing-like-it",
          message: "'nothing-like-it' does not match a vaulted capability or a disabled plugin",
        });
      }),
    ),
  );

  it.effect(
    "switches a disabled plugin back on, keeps the old settings, and unlinks its promoted skills",
    () =>
      run(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const home = yield* tempHome;
          const settings =
            '{\n  "model": "opus",\n  "enabledPlugins": { "plug@mkt": false, "plug@other": false }\n}\n';
          yield* write(home, "settings.json", settings);
          for (const market of ["mkt", "other"]) {
            yield* write(
              home,
              `plugins/cache/${market}/plug/1.0.0/skills/kept/SKILL.md`,
              capability("kept"),
            );
            yield* link(
              home,
              `skills/kept-${market}`,
              path.join(home, "plugins", "cache", market, "plug", "1.0.0", "skills", "kept"),
            );
          }
          const db = yield* Store.open(home);
          yield* Scan.scan(db, home);
          const capabilities = yield* TareCapabilities.make({ claudeHome: home });

          expect((yield* Activate.activate(db, home, "plug").pipe(Effect.flip)).message).toContain(
            "matches more than one disabled plugin",
          );
          // An agent's restore never switches a plugin on, by its key or by one of its skills.
          for (const name of ["plug@mkt", "skill:plug@mkt:kept"]) {
            expect((yield* capabilities.activate({ name, cwd: home, plugins: false })).action).toBe(
              "none",
            );
          }
          expect(yield* fs.readFileString(path.join(home, "settings.json"))).toBe(settings);
          const result = yield* capabilities.activate({ name: "plug@mkt", cwd: home });
          expect(result).toMatchObject({
            ok: true,
            action: "enable-plugin",
            id: "plug@mkt",
            was: "plugin-disabled",
            unpromoted: ["skill:plug@mkt:kept"],
          });
          expect(JSON.parse(yield* fs.readFileString(path.join(home, "settings.json")))).toEqual({
            model: "opus",
            enabledPlugins: { "plug@mkt": true, "plug@other": false },
          });
          const backups = (yield* fs.readDirectory(home)).filter((name) => name.endsWith(".bak"));
          expect(backups).toHaveLength(1);
          expect(yield* fs.readFileString(path.join(home, backups[0]!))).toBe(settings);
          expect(yield* fs.exists(path.join(home, "skills", "kept-mkt"))).toBe(false);
          // The same plugin name in another marketplace is someone else's.
          expect(yield* fs.exists(path.join(home, "skills", "kept-other", "SKILL.md"))).toBe(true);
        }),
      ),
  );
});

describe("edges and lookups under load", () => {
  it("matches a name as a whole word, as Python's \\b does", () => {
    expect(Edges.namesWholeWord("Then run hyperframes-core.", "hyperframes")).toBe(true);
    expect(Edges.namesWholeWord("Then run hyperframes_core.", "hyperframes")).toBe(false);
    expect(Edges.namesWholeWord("naïveté", "na")).toBe(false);
    expect(Edges.namesWholeWord("use the 𝒳audit", "audit")).toBe(false);
    expect(Edges.namesWholeWord("(audit)", "audit")).toBe(true);
  });

  it.effect("answers a lookup while another program is writing the graph", () =>
    run(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const home = yield* tempHome;
        yield* write(home, "skills/alpha/SKILL.md", capability("alpha", "Deploys the site."));
        const capabilities = yield* TareCapabilities.make({ claudeHome: home });
        // A home nothing has indexed yet is indexed by its first search.
        expect(
          (yield* capabilities.lookup({ query: "deploys", cwd: home })).map(
            (result) => result.name,
          ),
        ).toEqual(["alpha"]);
        const writer = yield* Effect.acquireRelease(
          Effect.sync(() => new NodeSqlite.DatabaseSync(path.join(home, "tare.db"))),
          (db) => Effect.sync(() => db.close()),
        );
        writer.exec("BEGIN IMMEDIATE");

        const results = yield* capabilities.lookup({ query: "deploy the site", cwd: home });
        expect(results.map((result) => result.name)).toEqual(["alpha"]);
        writer.exec("ROLLBACK");
        expect(
          writer.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'lookup'").get()?.n,
        ).toBe(1);
      }),
    ),
  );
});
