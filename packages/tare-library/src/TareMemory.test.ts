import { tareProposalNeedsYou } from "@t3tools/contracts/tareLibrary";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";

import * as Format from "./format.ts";
import * as Receipts from "./receipts.ts";
import * as TareLibrary from "./TareLibrary.ts";
import type * as TareMemory from "./TareMemory.ts";
import { type LintRef, memoryAt, pythonHome, run, shopRepository, walk } from "./testing.ts";

const CACHE = "the-cache-in-src-cache-py-holds-4-000-rows";

describe("TareMemory writes what the Python tare writes", () => {
  it.effect("raises proposals with the Python's receipts, duplicates and cards", () =>
    run(
      Effect.gen(function* () {
        const { dir, home, expected, expectSameAsPython } = yield* pythonHome;
        const { root } = yield* shopRepository(dir, expected.repo);
        const memory = yield* memoryAt(home);
        const calls: ReadonlyArray<TareMemory.ProposeInput> = [
          {
            kind: "finding",
            text: "Rows are  capped in `ROWS` at 4000, see src/cache.py and config.toml.",
            projects: [" shop "],
            tools: ["python", " "],
            tags: ["cache"],
            why: "it  overflows\notherwise",
            how: "raise ROWS",
            source: " sess-a ",
            excerpt: "ROWS = 4,000 in src/cache.py",
          },
          {
            kind: "finding",
            text: "Rows are capped in ROWS at 4000, see src/cache.py and config.toml always.",
            projects: ["shop"],
            source: "sess-b",
            by: "orchestrator",
          },
          {
            kind: "finding",
            text: "The limit is 3000 rows in `MAX_ROWS`, set in lib/missing.py and docs/guide.md; 12 retries.",
            scope: "universal",
            source: "sess-c",
            excerpt: "the limit is 4,000 rows; 12 retries",
            by: "learner",
          },
          {
            kind: "finding",
            text: "Naïve caching — the café job 😀 never retries.",
            scope: "tool",
            tools: ["cron"],
            source: "sess-d",
            excerpt: "word   \n".repeat(100),
          },
          {
            kind: "preference",
            text: "Use uv for Python, never pip please.",
            when: ["uv", " "],
            scope: "universal",
            source: "sess-e",
            excerpt: "uv please",
            by: "person",
          },
          {
            kind: "finding",
            text: "An old rejected idea about caching tokens again.",
            scope: "universal",
            source: "sess-f",
            excerpt: "again",
          },
          {
            kind: "contest",
            text: "it also hides a slow start",
            target: "cache-fallback-hides-outage",
            source: "sess-g",
            excerpt: "slow start",
          },
          {
            kind: "supersede",
            text: "billing-cache-ttl-v2",
            target: " billing-cache-ttl ",
            scope: "tool",
            source: "sess-h",
          },
          {
            kind: "contest",
            text: "the cap is 5000 now",
            target: CACHE,
            source: "sess-i",
            excerpt: "ROWS = 5000",
          },
        ];
        const raised = yield* Effect.forEach(calls, (call) => memory.propose({ ...call, root }));
        yield* expectSameAsPython("propose");
        expect(raised[2]?.unsupported).toEqual(["`MAX_ROWS`", "lib/missing.py", "3000"]);
        expect(raised[5]?.duplicateOf).toBe("rejected 08aaaaaa: not true");
      }),
    ),
  );

  it.effect("forgets a preference by name", () =>
    run(
      Effect.gen(function* () {
        const { home, expectSameAsPython } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        yield* memory.forget(" use-uv-for-python-never-pip.md ");
        yield* expectSameAsPython("forget");
      }),
    ),
  );

  it.effect("saves a preference, and merges a repeat into the one already saved", () =>
    run(
      Effect.gen(function* () {
        const { home, expectSameAsPython } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        yield* memory.remember({
          text: "Deploys go out on Fridays only. No exceptions.\n\n**Why:** support is staffed",
          when: ["deploy", "release, [train]"],
          scope: "tool",
          tools: ["flyctl"],
          source: "  told   me ",
        });
        yield* memory.remember({
          text: "Sign only with team 4579TV9PFJ.",
          when: ["notarize"],
          scope: "project",
          projects: ["tare"],
          source: "ignored",
        });
        yield* memory.remember({
          text: "Tabs in Makefiles.",
          when: ["makefile"],
          name: "Makefile tabs!",
        });
        yield* expectSameAsPython("remember");
      }),
    ),
  );

  it.effect("refuses what the Python refuses, and changes nothing", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, home } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        const before = yield* walk(home);
        const reason = (input: TareMemory.ProposeInput) =>
          Effect.flip(memory.propose(input)).pipe(Effect.map((error) => error.reason));
        expect(yield* reason({ kind: "finding", text: " \n ", scope: "universal" })).toBe(
          "invalid",
        );
        expect(yield* reason({ kind: "finding", text: "A claim", scope: "everywhere" })).toBe(
          "invalid",
        );
        expect(yield* reason({ kind: "finding", text: "A claim with no project" })).toBe("invalid");
        expect(
          yield* reason({ kind: "preference", text: "A choice", scope: "universal", when: [" "] }),
        ).toBe("invalid");
        expect(yield* reason({ kind: "supersede", text: "new-name" })).toBe("invalid");
        expect(yield* reason({ kind: "contest", text: "wrong", target: "no-such-entry" })).toBe(
          "not-found",
        );
        expect(yield* reason({ kind: "contest", text: "wrong", target: "../settings" })).toBe(
          "invalid",
        );
        // A finding is archived or superseded, never deleted; nor is anything outside the brain.
        expect((yield* Effect.flip(memory.forget(CACHE))).reason).toBe("not-found");
        yield* fs.writeFileString(path.join(home, "settings.md"), "---\nname: x\n---\n\nKeep.\n");
        expect((yield* Effect.flip(memory.forget("../../settings"))).reason).toBe("not-found");
        yield* fs.remove(path.join(home, "settings.md"));
        expect(yield* walk(home)).toEqual(before);
      }),
    ),
  );
});

describe("TareMemory traits", () => {
  it.effect("carries a trait from a proposal with no term to a kept, always-on preference", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, home } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        const library = yield* TareLibrary.make({ claudeHome: home });
        const excerpt = '[shop] "stop adding   comments"\n[tare] "no comments please"';
        const proposed = yield* memory.propose({
          kind: "preference",
          text: "Write no comment unless the code cannot say it.",
          tags: ["style", "trait:decision"],
          trait: "correction",
          by: "learner",
          excerpt,
        });
        expect(proposed).toMatchObject({
          trait: "correction",
          scope: "universal",
          when: [],
          excerpt: '[shop] "stop adding comments"\n[tare] "no comments please"',
        });
        const journal = (yield* fs.readFileString(path.join(home, "brain", "proposals.jsonl")))
          .trim()
          .split("\n");
        expect(journal.at(-1)).toContain('"tags": ["style", "trait:correction"]');
        expect(
          (yield* library.listMemory).proposals.find((card) => card.id === proposed.id)?.trait,
        ).toBe("correction");

        // Only a trait may have no term, and only a universal preference is a trait.
        const refused = (input: TareMemory.ProposeInput) =>
          Effect.flip(memory.propose(input)).pipe(Effect.map((error) => error.reason));
        expect(yield* refused({ kind: "preference", text: "A choice", scope: "universal" })).toBe(
          "invalid",
        );
        expect(
          yield* refused({ kind: "preference", text: "A choice", tags: ["trait:correction"] }),
        ).toBe("invalid");
        expect(yield* refused({ kind: "finding", text: "A claim", trait: "decision" })).toBe(
          "invalid",
        );
        expect(
          yield* refused({
            kind: "preference",
            text: "A choice",
            trait: "decision",
            scope: "tool",
          }),
        ).toBe("invalid");

        yield* library.keep(proposed.id);
        const file = path.join(
          home,
          "brain",
          "preferences",
          "write-no-comment-unless-the-code-cannot-say-it.md",
        );
        const text = yield* fs.readFileString(file);
        expect(text).toContain("\napplies_when: []\n");
        expect(text).toContain("\ntrait: correction\n");
        expect(text).toMatch(/\naccepted: \d{4}-\d{2}-\d{2}\n/);
        const entry = (yield* library.listMemory).entries.find(
          (item) => item.name === "write-no-comment-unless-the-code-cannot-say-it",
        );
        expect(entry).toMatchObject({
          kind: "preference",
          trait: "correction",
          appliesWhen: [],
          status: "active",
          evidence: proposed.excerpt,
        });
        expect(entry?.savedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const untouched = (yield* library.listMemory).entries.filter(
          (item) => item.name !== entry?.name,
        );
        expect(untouched.some((item) => "trait" in item)).toBe(false);
      }),
    ),
  );
});

describe("TareMemory keeps traits and everything else apart", () => {
  it.effect("folds a trait only into a trait, and nothing else into a trait", () =>
    run(
      Effect.gen(function* () {
        const { home } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        const library = yield* TareLibrary.make({ claudeHome: home });
        const text = "Always run the nearby test file before committing anything.";
        const finding = yield* memory.propose({ kind: "finding", text, scope: "universal" });
        const trait = yield* memory.propose({ kind: "preference", text, trait: "preference" });
        expect(trait.duplicateOf).toBe("");
        // A repeat of each rides on its own kind: the finding's on the finding, the trait's on the trait.
        yield* memory.propose({ kind: "finding", text, scope: "universal" });
        yield* memory.propose({ kind: "preference", text, trait: "preference" });
        const cards = (yield* library.listMemory).proposals;
        expect(cards.map((card) => [card.id, card.trait, card.also.length])).toEqual(
          expect.arrayContaining([
            [finding.id, undefined, 1],
            [trait.id, "preference", 1],
          ]),
        );
        expect(cards.filter((card) => card.text === text)).toHaveLength(2);

        // A rejected trait is remembered against the next trait, not against a finding.
        yield* library.reject(trait.id, "not how I work");
        const afterTrait = yield* memory.propose({
          kind: "preference",
          text,
          trait: "preference",
        });
        expect(afterTrait.duplicateOf).toMatch(/^rejected .*not how I work$/);
        yield* library.reject(finding.id, "wrong");
        const afterFinding = yield* memory.propose({ kind: "finding", text, scope: "universal" });
        expect(afterFinding.duplicateOf).toMatch(/^rejected .*wrong$/);
      }),
    ),
  );
});

describe("TareMemory keeps what three conversations raise", () => {
  it.effect("keeps a finding at its third conversation, and leaves the rest to the developer", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { home } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        const library = yield* TareLibrary.make({ claudeHome: home });
        // The Python's home holds nothing raised more than twice.
        expect(yield* library.keepRepeated).toEqual([]);

        const text = "The staging queue drops messages larger than a megabyte without an error.";
        const raise = (source: string, said = text) =>
          memory.propose({ kind: "finding", text: said, scope: "universal", source });
        const first = yield* raise("sess-x");
        expect(first.sightings).toBe(1);
        // The same conversation saying it again is no second sighting; another one is.
        expect((yield* raise("sess-x")).sightings).toBe(1);
        expect((yield* raise("t3:thread-y", `${text} Again.`)).sightings).toBe(2);
        expect(yield* library.keepRepeated).toEqual([]);
        const waiting = (yield* library.listProposals).find((card) => card.id === first.id);
        expect([waiting?.sightings, waiting && tareProposalNeedsYou(waiting)]).toEqual([2, false]);
        expect((yield* raise("sess-z")).sightings).toBe(3);

        // Each of these was shown by three conversations too, and still needs a look.
        const seen = { source: "sess-1", sources: ["sess-1", "sess-2", "sess-3"] };
        const held = [
          yield* memory.propose({
            kind: "finding",
            text: "The deploy job reads ghp_0123456789abcdefghijABCD from its environment.",
            scope: "universal",
            ...seen,
          }),
          yield* memory.propose({
            kind: "finding",
            text: "The import limit is 3000 rows for every tenant.",
            scope: "universal",
            excerpt: "the limit is 4,000 rows",
            ...seen,
          }),
          yield* memory.propose({
            kind: "finding",
            text: "An old rejected idea about caching tokens again.",
            scope: "universal",
            ...seen,
          }),
          yield* memory.propose({
            kind: "contest",
            text: "it also hides a slow start",
            target: "cache-fallback-hides-outage",
            ...seen,
          }),
        ];
        // A trait is filed once, with every session that showed it.
        const trait = yield* memory.propose({
          kind: "preference",
          trait: "preference",
          text: "Report what changed in one short paragraph, never a list.",
          excerpt: '[shop] "one paragraph please"\n[api] "no lists, one paragraph"',
          ...seen,
        });
        // The contest rides on the one the Python's home already held for that entry.
        expect(held.map((card) => card.sightings)).toEqual([3, 3, 3, 4]);

        expect(yield* library.keepRepeated).toEqual([first.id, trait.id]);
        const { findings, preferences } = yield* memory.entries;
        expect(findings.some(({ item }) => item.body.startsWith(text))).toBe(true);
        expect(preferences.find(({ item }) => item.body.startsWith(trait.text))?.item.trait).toBe(
          "preference",
        );
        // The decision says nobody was asked, in a key the Python does not read.
        const decisions = (yield* fs.readFileString(`${home}/brain/decisions.jsonl`))
          .split("\n")
          .map(Format.parseJsonObject);
        expect(decisions.find((decision) => decision?.["id"] === first.id)).toMatchObject({
          status: "accepted",
          auto: true,
        });
        const left = yield* library.listProposals;
        expect(
          held.slice(0, 3).map((card) => {
            const still = left.find((other) => other.id === card.id);
            return still !== undefined && tareProposalNeedsYou(still);
          }),
        ).toEqual([true, true, true]);
        expect(
          left
            .filter((card) => card.kind === "contest")
            .map((card) => [card.sightings, tareProposalNeedsYou(card)]),
        ).toEqual([[4, true]]);
        expect(yield* library.keepRepeated).toEqual([]);
      }),
    ),
  );
});

const PYTHON_NOW_S = 1797845400.25;
const DAY_S = 24 * 60 * 60;

/** A finding three conversations raised, as a row the Python filed: no duplicate was looked for. */
const raisedThrice = (id: string, text: string, excerpt = "") =>
  JSON.stringify({
    id: id.padEnd(32, "0"),
    kind: "finding",
    text,
    at: PYTHON_NOW_S,
    scope: "universal",
    source: `${id}-1`,
    seen: [`${id}-2`, `${id}-3`],
    excerpt,
    by: "session",
  });

describe("TareMemory tidies what it saved unasked", () => {
  it.effect("merges a duplicate into the more used entry and leaves the developer's alone", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { home } = yield* pythonHome;
        const library = yield* TareLibrary.make({ claudeHome: home });
        const finding = (name: string) => `${home}/brain/findings/${name}.md`;
        const filed = (rows: ReadonlyArray<string>) =>
          fs.writeFileString(`${home}/brain/proposals.jsonl`, `${rows.join("\n")}\n`, {
            flag: "a",
          });
        const written = (names: ReadonlyArray<string>, at = PYTHON_NOW_S) =>
          Effect.forEach(names, (name) => fs.utimes(finding(name), at, at));
        const statusOf = (name: string) =>
          library.listMemory.pipe(
            Effect.map(({ entries }) => entries.find((entry) => entry.name === name)?.status),
          );

        const older = "the-nightly-export-writes-its-archive-to-the-scratch-volume";
        const used = "every-nightly-export-writes-its-archive-to-the-scratch-volum";
        const theirs = "deploys-to-the-staging-cluster-need-the-flag-file-checked-in";
        const repeat = "all-deploys-to-the-staging-cluster-need-the-flag-file-checke";
        const edited = "the-billing-worker-retries-a-failed-charge-four-times-then-s";
        const editedTwin = "our-billing-worker-retries-a-failed-charge-four-times-then-s";
        yield* filed([
          raisedThrice(
            "a1",
            "The nightly export writes its archive to the scratch volume before upload.",
            "it lands on scratch first",
          ),
          raisedThrice(
            "a2",
            "Every nightly export writes its archive to the scratch volume before upload.",
          ),
          raisedThrice("b1", "Deploys to the staging cluster need the flag file checked in first."),
          raisedThrice("c1", "The billing worker retries a failed charge four times then stops."),
          raisedThrice("c2", "Our billing worker retries a failed charge four times then stops."),
        ]);
        // The developer keeps one by hand; the rest are kept with nobody asked.
        yield* library.keep("b1".padEnd(32, "0"));
        expect(yield* library.keepRepeated).toHaveLength(4);
        yield* filed([
          raisedThrice(
            "b2",
            "All deploys to the staging cluster need the flag file checked in first.",
          ),
        ]);
        expect(yield* library.keepRepeated).toHaveLength(1);
        yield* written([older, used, theirs, repeat]);
        // Written an hour after tare saved them: somebody edited these two.
        yield* written([edited, editedTwin], PYTHON_NOW_S + 3600);
        yield* fs.writeFileString(
          `${home}/tare/injections.jsonl`,
          `${JSON.stringify({ at: "2026-12-20T10:00:00Z", names: [used] })}\n`,
          { flag: "a" },
        );
        const before = yield* fs.readFileString(finding(theirs));

        const merges = yield* library.tidy;
        expect(merges.map(({ keep, drop }) => [keep.name, drop.name]).toSorted()).toEqual([
          [theirs, repeat],
          [used, older],
        ]);
        // The one that stays keeps its words and gains the other's evidence.
        const kept = yield* fs.readFileString(finding(used));
        expect(kept).toContain("Every nightly export writes its archive");
        expect(kept).toContain("> Evidence: it lands on scratch first");
        expect(yield* statusOf(used)).toBe("active");
        const archived = (yield* library.listMemory).entries.find((entry) => entry.name === older);
        expect([archived?.status, archived?.statusNote]).toEqual([
          "archived",
          `Tidied up: it says the same as ${used}, which is kept.`,
        ]);
        // The developer's own entry takes the duplicate and is not written.
        expect(yield* fs.readFileString(finding(theirs))).toBe(before);
        expect([yield* statusOf(edited), yield* statusOf(editedTwin)]).toEqual([
          "active",
          "active",
        ]);
        // The journal says what happened in keys the Python does not read, the kept date unchanged.
        const decisions = (yield* fs.readFileString(`${home}/brain/decisions.jsonl`))
          .split("\n")
          .map(Format.parseJsonObject);
        expect(decisions.findLast((decision) => decision?.["id"] === "a1".padEnd(32, "0"))).toEqual(
          expect.objectContaining({
            status: "accepted",
            auto: true,
            at: PYTHON_NOW_S,
            merged_with: used,
            reason: `Tidied up: it says the same as ${used}, which is kept.`,
          }),
        );
        // Restore brings it back, and it is the developer's from then on.
        expect(yield* library.tidy).toEqual([]);
        yield* library.confirm(older);
        yield* written([older]);
        expect(yield* library.tidy).toEqual([]);
        expect(yield* statusOf(older)).toBe("active");
      }),
    ),
  );

  it.effect("does not save again what was archived in the last two weeks", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { home } = yield* pythonHome;
        const library = yield* TareLibrary.make({ claudeHome: home });
        const name = "the-search-index-is-rebuilt-from-the-replica-every-sunday-ni";
        const journal = `${home}/brain/proposals.jsonl`;
        yield* fs.writeFileString(
          journal,
          `${raisedThrice("d1", "The search index is rebuilt from the replica every Sunday night.")}\n`,
          { flag: "a" },
        );
        expect(yield* library.keepRepeated).toHaveLength(1);
        yield* library.archive(name, "not since the move to the new cluster");
        yield* fs.utimes(`${home}/brain/findings/${name}.md`, PYTHON_NOW_S, PYTHON_NOW_S);

        const again = "d2".padEnd(32, "0");
        yield* fs.writeFileString(
          journal,
          `${raisedThrice("d2", "Our search index is rebuilt from the replica every Sunday night.")}\n`,
          { flag: "a" },
        );
        expect(yield* library.keepRepeated).toEqual([]);
        yield* TestClock.adjust(`${13 * DAY_S} seconds`);
        expect(yield* library.keepRepeated).toEqual([]);
        // It waits where the developer can decide it.
        expect((yield* library.listProposals).some((card) => card.id === again)).toBe(true);
        yield* TestClock.adjust(`${2 * DAY_S} seconds`);
        expect(yield* library.keepRepeated).toEqual([again]);
      }),
    ),
  );
});

describe("TareMemory notices entries whose files moved", () => {
  it.effect("pins an entry at first sight, then reports what changed at HEAD", () =>
    run(
      Effect.gen(function* () {
        const { dir, home, expected, expectSameAsPython } = yield* pythonHome;
        const { root, commit } = yield* shopRepository(dir, expected.repo);
        const memory = yield* memoryAt(home);
        const python = expected.scenarios["stale-moved"]!;

        expect(yield* memory.stale({ root })).toEqual(expected.scenarios["stale-first"]!.stale);
        yield* expectSameAsPython("stale-first");

        yield* commit(1);
        expect(
          (yield* memory.stale({ root })).map(({ name, changed }) => ({ name, changed })),
        ).toEqual(python.stale);

        const { findings } = yield* memory.entries;
        const bodies = new Map(
          findings.filter((f) => f.item.scope === "project").map((f) => [f.item.name, f.item.body]),
        );
        const notes: Record<string, string> = {};
        for (const { item } of findings) {
          if (item.scope !== "project" || item.status === "archived") continue;
          if (!item.projects.includes("shop")) continue;
          notes[item.name] = yield* memory.staleNote({
            name: item.name,
            body: item.body,
            links: item.links,
            root,
            bodies,
          });
        }
        expect(notes).toEqual(python.notes);

        // From a subfolder: the repository is found, and its entries are filed under its name.
        // The Python counts all six waiting cards. Four are a finding or preference raised once,
        // which here waits unasked; the contest and the supersede still need the developer.
        expect(python.attention?.proposals).toBe(6);
        expect(yield* memory.attention(`${root}/src`)).toEqual({
          ...python.attention,
          proposals: 2,
        });
        expect(
          (yield* memory.reviewDue).map(({ name, reviewBy }) => ({ name, review: reviewBy })),
        ).toEqual(python.review);
        yield* expectSameAsPython("stale-moved");
      }),
    ),
  );

  it("counts 4000 and 4,000 as the same number, and leaves single digits alone", () => {
    expect(Receipts.unsupported("It holds 4000 rows", "holds 4,000 rows")).toEqual([]);
    expect(Receipts.unsupported("It holds 3000 rows", "holds 4,000 rows")).toEqual(["3000"]);
    expect(Receipts.unsupported("Needs Python 3 and 2 workers", "python, workers")).toEqual([]);
    expect(Receipts.unsupported("It holds 4000 rows", " \n ")).toEqual(["no evidence quoted"]);
    // Python's whitespace, not JavaScript's: U+0085 separates words, a byte order mark is text.
    expect(Receipts.unsupported("It runs `a b`", "a\u0085b")).toEqual([]);
    expect(Receipts.unsupported("It holds rows", "\u001c")).toEqual(["no evidence quoted"]);
    expect(Receipts.unsupported("It holds rows", "\ufeff")).toEqual([]);
  });
});

describe("TareMemory recall", () => {
  it.effect("ranks findings as the Python does, and rebuilds when a file goes", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, home, expected } = yield* pythonHome;
        const memory = yield* memoryAt(home);
        for (const { query, project, results } of expected.scenarios.recall!.recall!) {
          const found = yield* memory.recall(query, { project });
          expect(
            found.map((r) => ({ name: r.name, in_scope: r.inScopeHere })),
            `${query} in ${project}`,
          ).toEqual(results.map(({ name, in_scope }) => ({ name, in_scope })));
          found.forEach((r, index) => expect(r.score).toBeCloseTo(results[index]!.score, 12));
          const rest = yield* memory.recall(query, { project, offset: 1 });
          expect(rest.slice(0, results.length - 1).map((r) => r.name)).toEqual(
            results.slice(1).map((r) => r.name),
          );
        }
        // Search made tare.db, but it holds no use table: skill use is still unknown.
        const library = yield* TareLibrary.make({ claudeHome: home });
        expect((yield* library.listSkills).indexed).toBe(false);
        yield* fs.remove(path.join(home, "brain", "findings", "old-cache-lived-in-redis.md"));
        expect(yield* memory.recall("redis", { project: "shop" })).toEqual([]);
      }),
    ),
  );

  it.effect("reads no file on a second listing of an unchanged brain", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, home } = yield* pythonHome;
        let reads = 0;
        const counting = FileSystem.make({
          ...fs,
          readFile: (file) =>
            Effect.suspend(() => {
              reads += 1;
              return fs.readFile(file);
            }),
        });
        const memory = yield* memoryAt(home).pipe(
          Effect.provideService(FileSystem.FileSystem, counting),
        );
        const first = yield* memory.entries;
        const afterFirst = reads;
        expect(first.findings.length + first.preferences.length).toBe(afterFirst);
        expect(yield* memory.entries).toEqual(first);
        expect(reads).toBe(afterFirst);

        const file = path.join(home, "brain", "findings", "billing-cache-ttl.md");
        yield* fs.writeFileString(
          file,
          (yield* fs.readFileString(file)).replace("an hour", "a day"),
        );
        const again = yield* memory.entries;
        expect(reads).toBe(afterFirst + 1);
        expect(again.findings.find((f) => f.stem === "billing-cache-ttl")?.item.summary).toBe(
          "The billing cache drops rows after a day.",
        );

        // Not UTF-8: the Python skips it, and so must this, or a damaged file gets injected.
        yield* fs.writeFile(
          path.join(home, "brain", "findings", "damaged.md"),
          Uint8Array.from([...new TextEncoder().encode("---\nname: damaged\n---\n\nBody "), 0xff]),
        );
        const stems = (yield* memory.entries).findings.map((f) => f.stem);
        expect(stems).not.toContain("damaged");
        expect(stems).toHaveLength(again.findings.length);
      }),
    ),
  );
});

describe("TareMemory lint", () => {
  it.effect("reports repeats, doubles and conflicts, and files each repeat once", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, dir, home, expected } = yield* pythonHome;
        const python = expected.scenarios.lint!;
        const base = path.join(dir, "lint-projects");
        const write = (file: string, text: string) =>
          fs
            .makeDirectory(path.dirname(file), { recursive: true })
            .pipe(Effect.andThen(fs.writeFileString(file, text)));
        yield* write(path.join(home, "CLAUDE.md"), expected.lint.claude_md);
        const memories = new Map(Object.entries(expected.lint.missing));
        for (const [name, project] of Object.entries(expected.lint.projects)) {
          yield* write(path.join(base, name, "CLAUDE.md"), project["CLAUDE.md"]);
          memories.set(path.join(base, name).replaceAll("/", "-"), project.memory);
        }
        for (const [key, files] of memories) {
          for (const [name, text] of Object.entries(files)) {
            yield* write(path.join(home, "projects", key, "memory", name), text);
          }
        }
        const show = (entry: LintRef) => {
          let ref = entry.ref.replace(base, "@BASE@").replace(home, "@HOME@");
          for (const key of memories.keys()) {
            ref = ref.replace(key, `@KEY:${key.split("-").at(-1)}@`);
          }
          return { store: entry.store, project: entry.project, ref, text: entry.text };
        };

        const memory = yield* memoryAt(home, 0x41);
        const journal = path.join(home, "brain", "proposals.jsonl");
        const was = yield* fs.readFileString(journal);
        const report = yield* memory.lint;
        expect({
          repeats: report.repeats.map((group) => group.map(show)),
          twice: report.twice.map((group) => group.map(show)),
          conflicts: report.conflicts.map((pair) => pair.map(show)),
        }).toEqual(python.report);

        const filed = yield* memory.proposePromotions(report);
        expect(filed.map((id) => id.slice(0, 8))).toEqual(python.filed);
        expect((yield* fs.readFileString(journal)).slice(was.length)).toBe(python.journal);
        expect(yield* memory.proposePromotions(yield* memory.lint)).toEqual(python.again);
        expect(yield* memory.promote(["no such repeat"])).toEqual([]);
      }),
    ),
  );
});

describe("TareMemory keeps a project's findings in its repository", () => {
  const SHOP = ["guide-explains-the-cache", "shop-config-is-toml", CACHE];
  const teammate = (name: string, scope = "project") =>
    Format.renderFindingFile({
      name,
      scope,
      tools: [],
      projects: ["shop"],
      tags: [],
      source: "a teammate",
      accepted: "2026-12-01",
      reviewBy: "2027-12-01",
      evidenceSha: "",
      commit: "",
      text: `${name} is true of the shop.`,
      why: "",
      how: "",
      excerpt: "",
    });

  it.effect("writes them to the main checkout, byte for byte, and takes them out again", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, dir, home, expected } = yield* pythonHome;
        const { root, git } = yield* shopRepository(dir, expected.repo);
        const worktree = path.join(dir, "shop-elsewhere");
        yield* git("worktree", "add", "-q", worktree);
        const outside = path.join(dir, "not-a-repository");
        yield* fs.makeDirectory(outside);
        const memory = yield* memoryAt(home);
        const findings = path.join(home, "brain", "findings");
        const brainBefore = yield* walk(findings);
        const folder = path.join(root, ".tare", "memory");

        const kept = yield* memory.syncRepos([worktree, outside]);

        const inRepo = yield* walk(folder);
        expect([...inRepo.keys()].toSorted()).toEqual(SHOP.map((n) => `${n}.md`).toSorted());
        for (const [file, text] of inRepo) expect(text, file).toBe(brainBefore.get(file));
        expect(yield* walk(findings)).toEqual(brainBefore);
        expect([...kept].toSorted()).toEqual(SHOP.map((n) => [n, folder]).toSorted());
        expect(yield* fs.exists(path.join(worktree, ".tare"))).toBe(false);
        expect(yield* fs.exists(path.join(outside, ".tare"))).toBe(false);

        // Archived in the brain: no longer the project's standing knowledge, so it leaves.
        const archived = path.join(findings, "shop-config-is-toml.md");
        yield* fs.writeFileString(
          archived,
          Format.setFrontmatterKey(yield* fs.readFileString(archived), "status", "archived"),
        );
        // Somebody deleted this one from the checkout; the brain still holds it.
        yield* fs.remove(path.join(folder, `${CACHE}.md`));
        const after = yield* memory.syncRepos([root]);
        expect([...after.keys()].toSorted()).toEqual(
          ["guide-explains-the-cache", CACHE].toSorted(),
        );
        expect(yield* fs.exists(path.join(folder, "shop-config-is-toml.md"))).toBe(false);
        expect(yield* fs.readFileString(path.join(folder, `${CACHE}.md`))).toBe(
          brainBefore.get(`${CACHE}.md`),
        );
        expect(yield* memory.keptInRepos).toEqual(after);
      }),
    ),
  );

  it.effect("takes in a file the brain never held, and lets the brain win a disagreement", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, dir, home, expected } = yield* pythonHome;
        const { root } = yield* shopRepository(dir, expected.repo);
        const memory = yield* memoryAt(home);
        const findings = path.join(home, "brain", "findings");
        const folder = path.join(root, ".tare", "memory");
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(path.join(folder, "pulled-in.md"), teammate("pulled-in"));
        // A repository may only speak for itself: nothing it holds becomes memory everywhere.
        yield* fs.writeFileString(
          path.join(folder, "for-everyone.md"),
          teammate("for-everyone", "universal"),
        );
        yield* fs.writeFileString(path.join(folder, "notes.md"), "No frontmatter here.\n");

        const kept = yield* memory.syncRepos([root]);

        expect(yield* fs.readFileString(path.join(findings, "pulled-in.md"))).toBe(
          teammate("pulled-in"),
        );
        expect(kept.has("pulled-in")).toBe(true);
        expect(kept.has("for-everyone")).toBe(false);
        expect(yield* fs.exists(path.join(findings, "for-everyone.md"))).toBe(false);
        expect(yield* fs.exists(path.join(folder, "for-everyone.md"))).toBe(true);
        expect(yield* fs.exists(path.join(folder, "notes.md"))).toBe(true);
        expect((yield* memory.entries).findings.map((f) => f.stem)).toContain("pulled-in");

        // Only the checkout's copy changed since the two agreed: a pulled edit, so it comes in.
        const ours = path.join(findings, "shop-config-is-toml.md");
        const theirs = path.join(folder, "shop-config-is-toml.md");
        const agreed = yield* fs.readFileString(ours);
        yield* fs.writeFileString(theirs, `${agreed}\nPulled from a teammate.\n`);
        yield* memory.syncRepos([root]);
        expect(yield* fs.readFileString(ours)).toBe(`${agreed}\nPulled from a teammate.\n`);

        // Both changed: the brain is the store of record, and the checkout's copy is rewritten.
        yield* fs.writeFileString(ours, `${agreed}\nDecided here.\n`);
        yield* fs.writeFileString(theirs, `${agreed}\nAnd changed there as well.\n`);
        yield* memory.syncRepos([root]);
        expect(yield* fs.readFileString(ours)).toBe(`${agreed}\nDecided here.\n`);
        expect(yield* fs.readFileString(theirs)).toBe(`${agreed}\nDecided here.\n`);
      }),
    ),
  );
});
