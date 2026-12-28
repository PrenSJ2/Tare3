import { describe, expect, it } from "@effect/vitest";
import { CARRY_ON_OPENING, REFLECT_PROMPT_SIGNATURE } from "@t3tools/tare-library/promptSignatures";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import { run, tempHome, writeFile } from "../test/support.ts";
import {
  callBatches,
  MAX_PROPOSALS,
  MAX_SESSIONS,
  pickSessions,
  readTraits,
  readTypedSession,
  readYouState,
  runYouPass,
  type TraitRequest,
  youCorpus,
  type YouSession,
} from "./you.ts";

const NOW_MS = Date.UTC(2026, 11, 21, 9, 30, 0);
const HOUR_MS = 60 * 60_000;

const user = (cwd: string, content: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "user", cwd, message: { content }, ...extra });
const assistant = (said: string) =>
  JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: said }] } });
const transcript = (cwd: string, typed: ReadonlyArray<string>) =>
  typed.flatMap((said) => [user(cwd, said), assistant("Done.")]).join("\n");

const session = (
  stem: string,
  project: string,
  typed: ReadonlyArray<string>,
  ageHours = 1,
): YouSession => ({
  stem,
  project,
  cwd: `/home/user/${project}`,
  typed: typed.map((said) => ["Done.", said] as const),
  size: 1,
  mtimeMs: NOW_MS - ageHours * HOUR_MS,
});

const SUITE = "Never run the whole suite, only the test file next to the change.";
const reply = (lists: {
  readonly traits?: ReadonlyArray<unknown>;
  readonly leads?: ReadonlyArray<unknown>;
}) => `Here:\n${JSON.stringify({ traits: [], leads: [], ...lists })}`;
const trait = (said: string, evidence: ReadonlyArray<readonly [string, string]>) => ({
  kind: "correction",
  text: said,
  evidence: evidence.map(([project, quote]) => ({ project, quote })),
});

describe("the You pass reads only what the developer typed", () => {
  it("leaves out the supervisor's carry-on, subagent lines and a prompt of tare's own", () => {
    const cwd = "/home/user/shop";
    const read = readTypedSession(
      [
        user(cwd, "Fix the date filter."),
        assistant("Fixed."),
        user(cwd, `${CARRY_ON_OPENING}\n\nRun the whole suite before you stop.`),
        user(cwd, "Always run every test.", { isSidechain: true }),
        user(cwd, `${REFLECT_PROMPT_SIGNATURE} Do not use tools.`),
        user(cwd, "No, only the test next to the change."),
      ].join("\n"),
    );
    expect(read?.typed.map(([, typed]) => typed)).toEqual([
      "Fix the date filter.",
      "No, only the test next to the change.",
    ]);
    expect(read?.cwd).toBe(cwd);
  });

  it("reads nothing from tare's own model call or a one-message session", () => {
    const cwd = "/home/user/shop";
    expect(
      readTypedSession(transcript(cwd, [`${REFLECT_PROMPT_SIGNATURE} x`, "one", "two"])),
    ).toBeNull();
    expect(readTypedSession(transcript(cwd, ["Summarise this diff."]))).toBeNull();
  });
});

describe("the You pass spreads its cost caps over projects", () => {
  it("picks the newest session of every project before any project's second", () => {
    const pool = [
      ...Array.from({ length: 20 }, (_, n) => session(`shop-${n}`, "shop", ["a", "b"], n + 1)),
      session("api-0", "api", ["a", "b"], 30),
      session("docs-0", "docs", ["a", "b"], 40),
    ];
    const picked = pickSessions(pool);
    expect(picked).toHaveLength(MAX_SESSIONS);
    expect(picked.slice(0, 4).map((s) => s.stem)).toEqual(["shop-0", "api-0", "docs-0", "shop-1"]);
  });

  it("splits long sessions over at most three calls, each holding every project", () => {
    const long = Array.from({ length: 6 }, () => "x".repeat(1200));
    const picked = pickSessions(
      Array.from({ length: 30 }, (_, n) => session(`s${n}`, `p${n % 3}`, long, n + 1)),
    );
    const batches = callBatches(picked);
    expect(batches).toHaveLength(3);
    expect(batches.flat()).toHaveLength(MAX_SESSIONS);
    for (const batch of batches) {
      expect(new Set(batch.map((s) => s.project)).size).toBe(3);
    }
    expect(callBatches([session("one", "shop", ["a", "b"])])).toHaveLength(1);
  });
});

describe("the You pass believes a quote only when the developer typed it there", () => {
  const corpus = youCorpus(
    [
      session("s1", "shop", ["Fix the filter.", `No, stop. ${SUITE}`]),
      session("s2", "api", ["never  run the whole suite here, it is slow", "Commit it."]),
      session("s3", "docs", ["Add a page.", "Good."]),
      session("s4", "shop", ["Again: run just the test beside the change.", "Good."]),
    ],
    [
      {
        kind: "decision",
        text: "Ask before pushing.",
        project: "notes",
        quote: "do not push until I say so",
        session: "old",
      },
    ],
  );

  it("keeps a trait two projects and three sessions show, with the session of each quote", () => {
    const twoSessions = [
      ["Shop", "Never run the whole suite, only the test file next to the change"],
      ["api", "“Never run the whole suite here, it is slow”"],
    ] as const;
    const found = readTraits(
      reply({
        traits: [
          trait("Run only the tests next to the change.", [
            ...twoSessions,
            ["shop", "run just the test beside the change"],
          ]),
        ],
      }),
      corpus,
    );
    expect(found.leads).toEqual([]);
    expect(found.traits).toMatchObject([
      {
        kind: "correction",
        evidence: [
          { project: "shop", session: "s1" },
          { project: "api", session: "s2" },
          { project: "shop", session: "s4" },
        ],
      },
    ]);

    // Two projects in two sessions is one sighting short: each session is kept as a lead.
    const short = readTraits(
      reply({ traits: [trait("Run only the tests next to the change.", twoSessions)] }),
      corpus,
    );
    expect(short.traits).toEqual([]);
    expect(short.leads).toMatchObject([
      { project: "shop", session: "s1" },
      { project: "api", session: "s2" },
    ]);
  });

  it.each([
    ["a quote typed in another project", [["shop", SUITE] as const, ["docs", SUITE] as const]],
    [
      "a quote nobody typed",
      [["shop", SUITE] as const, ["api", "Only ever run the nearest test file"] as const],
    ],
    ["two quotes from one project", [["shop", SUITE] as const, ["shop", "No, stop."] as const]],
  ])("turns a trait into a lead when it rests on %s", (_name, evidence) => {
    const found = readTraits(reply({ traits: [trait("Run few tests.", evidence)] }), corpus);
    expect(found.traits).toEqual([]);
    expect(found.leads).toMatchObject([{ project: "shop", session: "s1", text: "Run few tests." }]);
  });

  it("drops what has no checked quote, a short quote, or no kind", () => {
    const found = readTraits(
      reply({
        traits: [
          trait("Be brief.", [
            ["shop", "Good."],
            ["docs", "Good."],
          ]),
          { ...trait("Run few tests.", [["shop", SUITE]]), kind: "habit" },
        ],
        leads: [
          { kind: "preference", text: "Write docs.", project: "docs", quote: "Add a manual" },
        ],
      }),
      corpus,
    );
    expect(found).toEqual({ traits: [], leads: [] });
  });

  it("lets a lead kept from an earlier pass stand as one project's evidence", () => {
    const found = readTraits(
      reply({
        traits: [
          {
            kind: "decision",
            text: "Ask before pushing.",
            evidence: [
              { project: "notes", quote: "do not push until I say so" },
              { project: "api", quote: "Commit it." },
            ],
          },
        ],
      }),
      youCorpus(
        [session("s2", "api", ["Commit it. Do not push.", "ok"])],
        [
          {
            kind: "decision",
            text: "Ask before pushing.",
            project: "notes",
            quote: "do not push until I say so",
            session: "old",
          },
        ],
      ),
    );
    expect(found.traits).toHaveLength(0);
    expect(found.leads).toMatchObject([{ project: "notes", session: "old" }]);
    const longer = readTraits(
      reply({
        traits: [
          {
            kind: "decision",
            text: "Ask before pushing.",
            evidence: [
              { project: "notes", quote: "do not push until I say so" },
              { project: "api", quote: "Commit it. Do not push." },
              { project: "api", quote: "Hold on, do not push that yet." },
            ],
          },
        ],
      }),
      youCorpus(
        [
          session("s2", "api", ["Commit it. Do not push.", "ok"]),
          session("s3", "api", ["Hold on, do not push that yet.", "ok"]),
        ],
        [
          {
            kind: "decision",
            text: "Ask before pushing.",
            project: "notes",
            quote: "do not push until I say so",
            session: "old",
          },
        ],
      ),
    );
    expect(longer.traits).toMatchObject([
      { evidence: [{ session: "old" }, { session: "s2" }, { session: "s3" }] },
    ]);
  });
});

/** A home whose `projects` folder holds `sessions`, each last written `ageHours` ago. */
const writeSessions = Effect.fn("test.writeSessions")(function* (
  home: string,
  sessions: ReadonlyArray<{
    readonly folder: string;
    readonly stem: string;
    readonly cwd: string;
    readonly typed: ReadonlyArray<string>;
    readonly ageHours?: number;
  }>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const item of sessions) {
    const file = path.join(home, "projects", item.folder, `${item.stem}.jsonl`);
    yield* writeFile(file, transcript(item.cwd, item.typed));
    const at = (NOW_MS - (item.ageHours ?? 1) * HOUR_MS) / 1000;
    yield* fs.utimes(file, at, at);
  }
});

const pass = (
  home: string,
  replies: ReadonlyArray<string | null> | ((prompt: string) => string | null),
  known: ReadonlyArray<string> = [],
) => {
  const prompts: string[] = [];
  const proposed: TraitRequest[] = [];
  return runYouPass({
    claudeHome: home,
    ask: (prompt) =>
      Effect.sync(() => {
        const answer =
          typeof replies === "function" ? replies(prompt) : (replies[prompts.length] ?? null);
        prompts.push(prompt);
        return Option.fromNullishOr(answer);
      }),
    propose: (request) =>
      Effect.sync(() => {
        proposed.push(request);
        return Option.some(`id-${proposed.length}`);
      }),
    known: Effect.succeed(known),
    // Stands in for git: a worktree folder named `<repo>-wt-<n>` belongs to `<repo>`, and nothing
    // remembers where a folder under `/gone` belonged.
    repositoryOf: (cwd) =>
      Effect.succeed(
        cwd.startsWith("/gone/")
          ? Option.none()
          : Option.some(cwd.replace(/-wt-\d+(?=\/|$)/, "").replace(/\/src$/, "")),
      ),
  }).pipe(Effect.map((last) => ({ last, prompts, proposed })));
};

const SHOP = [`No, stop. ${SUITE}`, "Good. Commit it."];
const API = ["Fix the 500 on /orders.", "never run the whole suite here, it is slow"];
const AGAIN = "Again: run just the test beside the change.";
const SHOP_AGAIN = [AGAIN, "Good. Commit it."];
/** Shown by three sessions in two projects, which is what it takes to be proposed. */
const TRAIT = trait("Run only the tests next to the change, never the whole suite.", [
  ["shop", SUITE],
  ["api", "never run the whole suite here, it is slow"],
  ["shop", AGAIN],
]);
/** Typed text long enough that three such sessions fill one model call. */
const LONG = Array.from({ length: 8 }, () => "plenty of words here ".repeat(55));
const one = (name: string, stem = `${name}-1`, ageHours = 1, typed = SHOP) => ({
  folder: `-home-user-${name}`,
  stem,
  cwd: `/home/user/${name}`,
  typed,
  ageHours,
});

describe("the You pass", () => {
  it.effect("proposes what three sessions in two projects show, then reads only what is new", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        yield* TestClock.setTime(NOW_MS);
        yield* writeSessions(home, [
          { folder: "-home-user-shop", stem: "shop-1", cwd: "/home/user/shop", typed: SHOP },
          // A worktree and a subfolder of the same repository are the same project.
          {
            folder: "-home-user-shop-wt-2",
            stem: "shop-2",
            cwd: "/home/user/shop-wt-2",
            typed: SHOP_AGAIN,
          },
          { folder: "-home-user-api-src", stem: "api-1", cwd: "/home/user/api/src", typed: API },
          {
            folder: "-tmp-x",
            stem: "tmp-1",
            cwd: "/private/tmp/pytest-of-user/pytest-3/x",
            typed: API,
          },
          {
            folder: "-home-user-shop",
            stem: "busy",
            cwd: "/home/user/shop",
            typed: SHOP,
            ageHours: 0.1,
          },
          {
            folder: "-home-user-shop",
            stem: "own",
            cwd: "/home/user/shop",
            typed: [`${REFLECT_PROMPT_SIGNATURE} Do not use tools.`, "x", "y"],
          },
        ]);
        // A subagent's transcript sits below its session's folder and is never listed.
        yield* writeFile(
          `${home}/projects/-home-user-shop/shop-1/subagents/agent-1.jsonl`,
          transcript("/home/user/docs", ["Always write a changelog entry.", "And a test."]),
        );

        const first = yield* pass(home, [reply({ traits: [TRAIT] })]);
        expect(first.prompts).toHaveLength(1);
        expect(first.prompts[0]).toContain("## Project: shop\n");
        expect(first.prompts[0]).toContain("## Project: api\n");
        expect(first.prompts[0]).not.toMatch(/pytest|changelog|shop-wt/);
        expect(first.proposed).toMatchObject([
          {
            kind: "correction",
            text: TRAIT.text,
            evidence: [
              { project: "shop", session: "shop-1" },
              { project: "api", session: "api-1" },
              { project: "shop", session: "shop-2" },
            ],
          },
        ]);
        expect(first.last).toEqual({
          startedAt: NOW_MS / 1000,
          sessionsRead: 3,
          proposed: 1,
          error: null,
          answered: true,
        });
        expect(Object.keys((yield* readYouState(home)).seen).toSorted()).toEqual([
          "api-1",
          "own",
          "shop-1",
          "shop-2",
          "tmp-1",
        ]);

        // Two hours on: the session that was still going is quiet, nothing else is new.
        yield* TestClock.adjust("2 hours");
        const second = yield* pass(home, [reply({})], [TRAIT.text]);
        expect(second.last.sessionsRead).toBe(1);
        expect(second.prompts[0]).toContain(`- ${TRAIT.text}`);
        expect(second.prompts[0]).not.toContain("api");
        expect((yield* pass(home, [])).prompts).toEqual([]);

        // A transcript that is gone leaves nothing behind.
        yield* (yield* FileSystem.FileSystem).remove(
          `${home}/projects/-home-user-api-src/api-1.jsonl`,
        );
        yield* pass(home, []);
        expect(Object.keys((yield* readYouState(home)).seen)).not.toContain("api-1");
      }),
    ),
  );

  it.effect("works back through the last 90 days, pass after pass", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        yield* TestClock.setTime(NOW_MS);
        // A state file from when the pass kept a watermark: the field means nothing now.
        yield* writeFile(
          `${home}/swarm/you.json`,
          JSON.stringify({
            sinceMs: NOW_MS - HOUR_MS,
            seen: {},
            leads: [{ kind: "correction", text: "Be brief.", project: "notes", quote: "x" }],
            last: null,
          }),
        );
        yield* writeSessions(home, [
          ...Array.from({ length: 8 }, (_, n) => one("shop", `shop-${n}`, 24 * (n + 1))),
          ...Array.from({ length: 8 }, (_, n) => one("api", `api-${n}`, 24 * (n + 1), API)),
          one("old", "old-1", 24 * 91),
        ]);

        const first = yield* pass(home, [reply({})]);
        expect(first.last.sessionsRead).toBe(MAX_SESSIONS);
        const second = yield* pass(home, [reply({})]);
        expect(second.last.sessionsRead).toBe(4);
        expect(second.prompts[0]).not.toContain("## Project: old");
        expect((yield* pass(home, [])).prompts).toEqual([]);

        const state = yield* readYouState(home);
        expect(Object.keys(state.seen)).toHaveLength(16);
        expect(state).not.toHaveProperty("sinceMs");
        expect(state.leads).toMatchObject([{ project: "notes", atMs: NOW_MS }]);
      }),
    ),
  );

  it.effect("keeps a habit as leads until three sessions in two projects show it", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        yield* TestClock.setTime(NOW_MS);
        yield* writeSessions(home, [
          { folder: "-home-user-shop", stem: "shop-1", cwd: "/home/user/shop", typed: SHOP },
        ]);
        const lead = { kind: "correction", text: TRAIT.text, project: "shop", quote: SUITE };
        // The same quote under words nothing like the trait's: it goes when the trait is filed.
        const reworded = { ...lead, kind: "preference", text: "Keep feedback loops short." };
        const first = yield* pass(home, [reply({ traits: [TRAIT], leads: [lead, reworded] })]);
        expect(first.proposed).toEqual([]);
        expect((yield* readYouState(home)).leads).toMatchObject([
          { text: reworded.text, atMs: NOW_MS },
          { project: "shop", session: "shop-1", quote: SUITE },
        ]);

        yield* TestClock.adjust("2 hours");
        yield* writeSessions(home, [
          {
            folder: "-home-user-api",
            stem: "api-1",
            cwd: "/home/user/api",
            typed: API,
            ageHours: -1,
          },
        ]);
        const second = yield* pass(home, [reply({ traits: [TRAIT] })]);
        expect(second.prompts[0]).toContain(`- [shop] (correction) ${TRAIT.text} -- "${SUITE}"`);
        expect(second.prompts[0]).not.toContain("## Project: shop");
        // A second project, but only the second session: both wait as leads.
        expect(second.proposed).toEqual([]);
        expect((yield* readYouState(home)).leads).toMatchObject([
          { project: "api", session: "api-1" },
          { project: "shop", session: "shop-1", text: TRAIT.text },
          { text: reworded.text },
        ]);

        yield* TestClock.adjust("2 hours");
        yield* writeSessions(home, [
          {
            folder: "-home-user-shop",
            stem: "shop-2",
            cwd: "/home/user/shop",
            typed: SHOP_AGAIN,
            ageHours: -3,
          },
        ]);
        const third = yield* pass(home, [reply({ traits: [TRAIT] })]);
        expect(third.proposed).toMatchObject([
          {
            evidence: [
              { project: "shop", session: "shop-1" },
              { project: "api", session: "api-1" },
              { project: "shop", session: "shop-2" },
            ],
          },
        ]);
        expect((yield* readYouState(home)).leads).toEqual([]);
      }),
    ),
  );

  it.effect("forgets a lead no second project showed in 60 days", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        yield* TestClock.setTime(NOW_MS);
        yield* writeSessions(home, [one("shop")]);
        const lead = { kind: "correction", text: TRAIT.text, project: "shop", quote: SUITE };
        yield* pass(home, [reply({ leads: [lead] })]);
        yield* TestClock.adjust("59 days");
        yield* pass(home, []);
        expect((yield* readYouState(home)).leads).toHaveLength(1);
        yield* TestClock.adjust("2 days");
        yield* pass(home, []);
        expect((yield* readYouState(home)).leads).toEqual([]);
      }),
    ),
  );

  it.effect("files at most five proposals, none of them already known", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        yield* TestClock.setTime(NOW_MS);
        const habits = [
          "alpha bravo charlie delta",
          "echo foxtrot golf hotel",
          "india juliet kilo lima",
          "mike november oscar papa",
          "quebec romeo sierra tango",
          "uniform victor whiskey xray",
          "yankee zulu amber bronze",
        ];
        yield* writeSessions(home, [
          { folder: "-home-user-shop", stem: "shop-1", cwd: "/home/user/shop", typed: habits },
          { folder: "-home-user-api", stem: "api-1", cwd: "/home/user/api", typed: habits },
          { folder: "-home-user-docs", stem: "docs-1", cwd: "/home/user/docs", typed: habits },
        ]);
        const traits = habits.map((habit) =>
          trait(`Always ${habit}.`, [
            ["shop", habit],
            ["api", habit],
            ["docs", habit],
          ]),
        );
        const got = yield* pass(home, [reply({ traits })], ["Always alpha bravo charlie delta."]);
        expect(got.proposed.map((p) => p.text)).toEqual(
          habits.slice(1, 1 + MAX_PROPOSALS).map((habit) => `Always ${habit}.`),
        );
        expect(got.last.proposed).toBe(MAX_PROPOSALS);
        // The one over the cap comes back through its quotes, one for each session.
        expect((yield* readYouState(home)).leads.map((lead) => [lead.text, lead.session])).toEqual(
          ["docs-1", "api-1", "shop-1"].map((stem) => ["Always yankee zulu amber bronze.", stem]),
        );
      }),
    ),
  );

  it.effect("marks nothing read when the model gives no answer", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        yield* TestClock.setTime(NOW_MS);
        yield* writeSessions(home, [
          { folder: "-home-user-shop", stem: "shop-1", cwd: "/home/user/shop", typed: SHOP },
          { folder: "-home-user-api", stem: "api-1", cwd: "/home/user/api", typed: API },
          one("shop", "busy", 0.1, SHOP_AGAIN),
        ]);
        const out = yield* pass(home, [null]);
        expect(out.last).toMatchObject({
          sessionsRead: 0,
          answered: false,
          error: "the model gave no answer",
        });
        expect(yield* readYouState(home)).toMatchObject({ seen: {}, failed: {} });

        // A pass with nothing to ask has not heard from the model either.
        const fs = yield* FileSystem.FileSystem;
        for (const file of ["-home-user-shop/shop-1", "-home-user-api/api-1"]) {
          yield* fs.utimes(`${home}/projects/${file}.jsonl`, NOW_MS / 1000, NOW_MS / 1000);
        }
        const idle = yield* pass(home, []);
        expect(idle.prompts).toEqual([]);
        expect(idle.last).toMatchObject({ answered: false, error: null });

        yield* TestClock.adjust("1 hour");
        const back = yield* pass(home, [reply({ traits: [TRAIT] })]);
        expect(back.proposed).toHaveLength(1);
        expect(back.last.answered).toBe(true);
      }),
    ),
  );

  it.effect("goes on past a call with no answer, and gives its sessions up at the second", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        yield* TestClock.setTime(NOW_MS);
        const names = ["shop", "api", "docs", "notes", "site", "tools"];
        yield* writeSessions(
          home,
          names.map((name, n) =>
            one(name, `${name}-1`, n + 1, name === "shop" ? ["UNANSWERABLE", ...LONG] : LONG),
          ),
        );
        const answer = (prompt: string) => (prompt.includes("## Project: shop") ? null : reply({}));

        const first = yield* pass(home, answer);
        expect(first.prompts).toHaveLength(2);
        expect(first.last).toMatchObject({ sessionsRead: 3, answered: true, error: null });
        const failed = (yield* readYouState(home)).failed;
        expect(Object.values(failed)).toEqual([1, 1, 1]);
        expect(failed).toHaveProperty("shop-1");

        // The same call goes unanswered again while another is answered: its sessions are given up.
        yield* writeSessions(home, [
          one("blog", "blog-1", 10, LONG),
          one("wiki", "wiki-1", 11, LONG),
        ]);
        const second = yield* pass(home, answer);
        expect(second.prompts).toHaveLength(2);
        expect(second.last).toMatchObject({ sessionsRead: 2, answered: true });
        const state = yield* readYouState(home);
        expect(state.failed).toEqual({});
        expect(Object.keys(state.seen)).toHaveLength(8);
        expect((yield* pass(home, answer)).prompts).toEqual([]);
      }),
    ),
  );

  it.effect("leaves unread a session whose folder is gone and belongs to no known repository", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        yield* TestClock.setTime(NOW_MS);
        yield* writeSessions(home, [
          one("shop"),
          { folder: "-gone-branch-a", stem: "gone-1", cwd: "/gone/branch-a", typed: API },
          { folder: "-gone-branch-b", stem: "gone-2", cwd: "/gone/branch-b", typed: API },
        ]);
        const first = yield* pass(home, [reply({ traits: [TRAIT] })]);
        expect(first.prompts[0]).not.toContain("branch-");
        expect(first.proposed).toEqual([]);
        expect(yield* readYouState(home)).toMatchObject({
          seen: { "shop-1": expect.any(Number) },
          unplaced: { "gone-1": NOW_MS, "gone-2": NOW_MS },
        });
        expect((yield* readYouState(home)).seen).not.toHaveProperty("gone-1");

        // Not asked about again at every pass, only now and then.
        yield* TestClock.adjust("2 hours");
        yield* pass(home, []);
        expect((yield* readYouState(home)).unplaced).toMatchObject({ "gone-1": NOW_MS });
        yield* TestClock.adjust("7 days");
        yield* pass(home, []);
        expect((yield* readYouState(home)).unplaced).toMatchObject({
          "gone-1": NOW_MS + 2 * HOUR_MS + 7 * 24 * HOUR_MS,
        });
      }),
    ),
  );
});
