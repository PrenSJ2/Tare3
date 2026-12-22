import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as Lookup from "./lookup.ts";
import * as Store from "./store.ts";
import { run, tempHome } from "./testing.ts";

const insertNode = (
  db: Store.Store,
  name: string,
  fields: { readonly purpose?: string; readonly when?: string; readonly tags?: string } = {},
) =>
  db
    .prepare(
      "INSERT INTO nodes (id, kind, name, state, purpose_line, when_to_use, tags) VALUES (?, 'skill', ?, 'live', ?, ?, ?)",
    )
    .run(`skill:${name}`, name, fields.purpose ?? "", fields.when ?? "", fields.tags ?? "");

const use = (db: Store.Store, name: string, invocations: number) =>
  db
    .prepare("INSERT INTO usage (node_id, invocations, sessions) VALUES (?, ?, 1)")
    .run(`skill:${name}`, invocations);

const names = (db: Store.Store, query: string, limit?: number) =>
  Lookup.lookup(db, query, limit).map((result) => result.name);

describe("lookup", () => {
  it.effect("ranks by text first and lets use decide only between comparable matches", () =>
    run(
      Effect.gen(function* () {
        const db = yield* Store.open(yield* tempHome);
        insertNode(db, "rust-pro", {
          purpose: "A Rust specialist for ownership, lifetimes and performance tuning",
          when: "Fire on Rust work: borrow-checker errors, async concurrency, performance",
          tags: "rust,performance,systems-programming,concurrency",
        });
        insertNode(db, "commit-formatter", {
          purpose: "Formats commit messages according to team conventions",
          tags: "git,commits,formatting",
        });
        const linter = { purpose: "Lints code for style and quality issues", tags: "lint,style" };
        insertNode(db, "obscure-linter", linter);
        insertNode(db, "popular-linter", linter);
        insertNode(db, "operators", { purpose: "rust or go performance" });
        // Rows an older tare left behind, of a kind nothing writes any more, are still found.
        db.exec(
          "INSERT INTO nodes (id, kind, name, tags, tag_source, upstream_ref) VALUES ('plugin:brag@brag', 'plugin', 'brag', 'video,launch', 'llm', 'main')",
        );
        use(db, "commit-formatter", 35);
        use(db, "popular-linter", 40);
        expect(Lookup.reindex(db)).toBe(6);
        expect(Lookup.reindex(db)).toBe(6);
        expect(Lookup.lookup(db, "launch video")).toMatchObject([
          { id: "plugin:brag@brag", kind: "plugin", state: "live", purposeLine: "", chains: [] },
        ]);

        expect(names(db, "optimize rust performance")).toEqual(["rust-pro", "operators"]);
        expect(names(db, "lint code style quality")).toEqual(["popular-linter", "obscure-linter"]);
        expect(names(db, "lint code style quality", 1)).toEqual(["popular-linter"]);
        // A word FTS5 would read as an operator is searched for like any other.
        expect(names(db, "OR")).toEqual(["operators"]);
        expect(names(db, "NEAR(")).toEqual([]);
        expect(names(db, "!!! ...")).toEqual([]);

        db.prepare("UPDATE nodes SET purpose_line = 'Formats Terraform plans' WHERE name = ?").run(
          "operators",
        );
        expect(names(db, "terraform")).toEqual([]);
        Lookup.reindex(db);
        expect(names(db, "terraform")).toEqual(["operators"]);
      }),
    ),
  );
});
