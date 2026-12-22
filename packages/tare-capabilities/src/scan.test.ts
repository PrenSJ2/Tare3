import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as Scan from "./scan.ts";
import * as Store from "./store.ts";
import { capability, link, nodesById, run, stashSkill, tempHome, write } from "./testing.ts";

const snapshot = (db: Store.Store) =>
  db
    .prepare("SELECT id, origin, state, est_tokens FROM nodes ORDER BY id")
    .all()
    .map((row) => ({ ...row }));

describe("scan", () => {
  it.effect("prunes a node whose file is gone but never one the vault holds", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome;
        yield* write(home, "skills/gone/SKILL.md", capability("gone"));
        yield* write(home, "skills/precious/SKILL.md", capability("precious-declared"));
        yield* write(home, "skills/vendor@thing/SKILL.md", capability("vendor@thing"));
        const db = yield* Store.open(home);
        expect(yield* Scan.scanUserSkills(db, home)).toBe(3);
        db.exec(
          "INSERT INTO usage (node_id, invocations, sessions) VALUES ('skill:precious-declared', 7, 3)",
        );

        yield* stashSkill(home, "precious");
        yield* fs.remove(path.join(home, "skills", "gone"), { recursive: true });
        // The row still says `live`: only the manifest knows the skill was shelved.
        yield* Scan.scanUserSkills(db, home);
        expect([...nodesById(db).keys()].toSorted()).toEqual([
          "skill:precious-declared",
          "skill:vendor@thing",
        ]);
        expect(nodesById(db).get("skill:precious-declared")?.state).toBe("live");

        expect(yield* Scan.scanVaulted(db, home)).toBe(1);
        expect(nodesById(db).get("skill:precious-declared")).toMatchObject({
          state: "vaulted",
          path: path.join(home, "vault", "skills", "precious", "SKILL.md"),
        });
        expect(
          db
            .prepare("SELECT invocations FROM usage WHERE node_id = ?")
            .get("skill:precious-declared")?.invocations,
        ).toBe(7);
      }),
    ),
  );

  it.effect("stops at a corrupt vault manifest before deleting anything", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome;
        yield* write(home, "skills/alpha/SKILL.md", capability("alpha"));
        yield* write(home, "agents/beta.md", capability("beta"));
        const db = yield* Store.open(home);
        yield* Scan.scan(db, home);

        yield* write(home, "vault/.git", "gitdir: elsewhere\n");
        yield* write(home, "vault/manifest.json", "{not valid json");
        yield* fs.remove(path.join(home, "skills", "alpha"), { recursive: true });
        yield* fs.remove(path.join(home, "agents", "beta.md"));

        const error = yield* Effect.flip(Scan.scan(db, home));
        expect(error._tag).toBe("VaultManifestError");
        expect(error.message).toContain(
          `git -C ${path.join(home, "vault")} checkout HEAD -- manifest.json`,
        );
        expect([...nodesById(db).keys()].toSorted()).toEqual(["agent:beta", "skill:alpha"]);
      }),
    ),
  );

  it.effect("commits each scanner and never creates the vault", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome;
        yield* write(home, "skills/alpha/SKILL.md", capability("alpha"));
        yield* write(home, "agents/beta.md", capability("beta"));
        yield* Effect.scoped(Store.open(home).pipe(Effect.flatMap((db) => Scan.scan(db, home))));

        expect(yield* fs.exists(path.join(home, "vault"))).toBe(false);
        const reopened = yield* Store.open(home);
        expect([...nodesById(reopened).keys()].toSorted()).toEqual(["agent:beta", "skill:alpha"]);
      }),
    ),
  );

  it.effect("clears what tagging derived when the file is gone, and keeps it otherwise", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome;
        yield* write(home, "skills/fading/SKILL.md", capability("fading"));
        yield* write(home, "skills/steady/SKILL.md", capability("steady"));
        const db = yield* Store.open(home);
        yield* Scan.scanUserSkills(db, home);
        db.exec(
          "UPDATE nodes SET purpose_line='Purpose.', when_to_use='When.', tags='a, b', tag_source='claude', content_hash='deadbeef', bucket='core'",
        );

        yield* fs.remove(path.join(home, "skills", "fading"), { recursive: true });
        yield* link(home, "skills/fading", path.join(home, "skills", "nonexistent-target"));
        yield* Scan.scanUserSkills(db, home);

        const nodes = nodesById(db);
        expect(nodes.get("skill:fading")).toMatchObject({
          purpose_line: "",
          when_to_use: "",
          tags: "",
          tag_source: null,
          content_hash: null,
          desc_raw: "",
          parse_error: "dangling symlink",
          bucket: "core",
        });
        expect(nodes.get("skill:steady")).toMatchObject({
          purpose_line: "Purpose.",
          tags: "a, b",
          tag_source: "claude",
          content_hash: "deadbeef",
        });
      }),
    ),
  );

  it.effect("gives the same graph whichever scanner runs first, and on a second pass", () =>
    run(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const build = Effect.gen(function* () {
          const home = yield* tempHome;
          yield* write(home, "skills/alpha/SKILL.md", capability("alpha"));
          yield* write(home, "skills/shelved-two/SKILL.md", capability("shelved-two"));
          yield* write(home, "agents/reviewer.md", capability("reviewer"));
          const cached = "plugins/cache/anthropics/superpowers/1.0.0/skills/brainstorming";
          yield* write(home, `${cached}/SKILL.md`, capability("brainstorming"));
          yield* link(home, "skills/brainstorming", path.join(home, cached));
          return { home, db: yield* Store.open(home) };
        });
        const scanners = [
          Scan.scanVaulted,
          Scan.scanUserSkills,
          Scan.scanAgents,
          Scan.scanPluginSkills,
        ];

        const forward = yield* build;
        yield* Effect.forEach(scanners, (scanner) => scanner(forward.db, forward.home));
        yield* stashSkill(forward.home, "shelved-two");
        yield* Effect.forEach(scanners, (scanner) => scanner(forward.db, forward.home));

        const backward = yield* build;
        const reversed = scanners.toReversed();
        yield* Effect.forEach(reversed, (scanner) => scanner(backward.db, backward.home));
        yield* stashSkill(backward.home, "shelved-two");
        yield* Effect.forEach(reversed, (scanner) => scanner(backward.db, backward.home));

        const first = snapshot(forward.db);
        expect(first).toEqual([
          { id: "agent:reviewer", origin: "user-authored", state: "live", est_tokens: 5 },
          { id: "skill:alpha", origin: "user-authored", state: "live", est_tokens: 5 },
          { id: "skill:shelved-two", origin: "user-authored", state: "vaulted", est_tokens: 6 },
          {
            id: "skill:superpowers@anthropics:brainstorming",
            origin: "user-authored",
            state: "live",
            est_tokens: 7,
          },
        ]);
        expect(snapshot(backward.db)).toEqual(first);
        yield* Scan.scan(forward.db, forward.home);
        expect(snapshot(forward.db)).toEqual(first);
      }),
    ),
  );

  it.effect("puts a node back to live once its file is back", () =>
    run(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const home = yield* tempHome;
        const db = yield* Store.open(home);
        db.exec(
          "INSERT INTO nodes (id, kind, name, origin, state, path) VALUES ('agent:gamma','agent','gamma','user-authored','vaulted','/gone/gamma.md')",
        );
        yield* write(home, "agents/gamma.md", capability("gamma"));
        yield* Scan.scanAgents(db, home);
        expect(nodesById(db).get("agent:gamma")).toMatchObject({
          state: "live",
          path: path.join(home, "agents", "gamma.md"),
        });
      }),
    ),
  );

  it.effect("leaves out a folder with no SKILL.md, which the Python recorded as a skill", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome;
        yield* write(home, "skills/real/SKILL.md", capability("real"));
        yield* write(home, "skills/.trash/old/notes.md", "not a skill\n");
        yield* fs.makeDirectory(path.join(home, "skills", "synced"));
        const db = yield* Store.open(home);
        db.exec(
          "INSERT INTO nodes (id, kind, name, origin, state, parse_error) VALUES ('skill:.trash','skill','.trash','user-authored','live','could not read: gone')",
        );
        expect(yield* Scan.scanUserSkills(db, home)).toBe(1);
        expect([...nodesById(db).keys()]).toEqual(["skill:real"]);
      }),
    ),
  );

  it.effect("scans a plugin's highest numbered version, never `unknown` beside one", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome;
        const plugin = "plugins/cache/acme-market/acme-plugin";
        yield* write(home, `${plugin}/0.9.0/skills/old/SKILL.md`, capability("old"));
        yield* write(home, `${plugin}/0.10.0/skills/new/SKILL.md`, capability("new"));
        yield* write(home, `${plugin}/unknown/skills/stray/SKILL.md`, capability("stray"));
        const db = yield* Store.open(home);
        expect(yield* Scan.scanPluginSkills(db, home)).toBe(1);
        expect([...nodesById(db).keys()]).toEqual(["skill:acme-plugin@acme-market:new"]);
      }),
    ),
  );
});
