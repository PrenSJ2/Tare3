import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import {
  fakePorts,
  golden,
  makeRepo,
  PYTHON_NOW_MS,
  readGolden,
  run,
  tempHome,
  walk,
  writeFile,
  writeSession,
} from "../test/support.ts";
import { CARRY_ON_OPENING } from "@t3tools/tare-library/promptSignatures";

import * as Learner from "./Learner.ts";
import { exchangesIn } from "./persona.ts";
import { readSession } from "./reflect.ts";

/** What the learner owns under the home: the rest of a golden home is the Python's input. */
const OWNED = [
  "CLAUDE.md",
  "swarm/",
  "tare/outcomes.json",
  "tare/skill-drafts/",
  "skills/",
  "projects/-Users-x-shop/memory/",
];

const owned = Effect.fn("test.owned")(function* (home: string) {
  const files = yield* walk(home);
  return new Map([...files].filter(([file]) => OWNED.some((prefix) => file.startsWith(prefix))));
});

interface PassFixture {
  readonly replies: Record<string, string>;
  readonly ages: Record<string, number>;
  readonly proposals: ReadonlyArray<Record<string, unknown>>;
  readonly summary: string;
}

/** A proposal request with the fields the Python left at their defaults dropped, as it records them. */
const asPythonCall = (request: Learner.ProposalRequest) =>
  request.kind === "contest"
    ? {
        kind: request.kind,
        text: request.text,
        target: request.target,
        source: request.source,
        excerpt: request.excerpt,
        by: request.by,
      }
    : {
        kind: request.kind,
        text: request.text,
        scope: request.scope,
        projects: request.projects,
        tools: request.tools,
        tags: request.tags,
        why: request.why,
        how: request.how,
        source: request.source,
        by: request.by,
      };

const broken = (detail: string) =>
  new Learner.LearnerError({ operation: "rebuildCapabilities", reason: "io", detail });

describe("Learner", () => {
  it.effect(
    "a pass asks what the Python tare asks, and saves nothing only two sessions showed",
    () =>
      run(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const fixture = JSON.parse(yield* readGolden("pass", "expected.json")) as PassFixture;
          const home = yield* tempHome();
          yield* fs.copy(yield* golden("pass", "before"), home, { overwrite: true });
          for (const [stem, age] of Object.entries(fixture.ages)) {
            const at = PYTHON_NOW_MS / 1000 - age;
            yield* fs.utimes(path.join(home, "projects", "-Users-x-shop", `${stem}.jsonl`), at, at);
          }
          yield* TestClock.setTime(PYTHON_NOW_MS);

          // The model is sent the prompts the Python sent, byte for byte, but for one line: the
          // Python had saved the first session's feedback by the second, and told it so.
          const prompts = new Map<string, string>();
          for (const stem of Object.keys(fixture.replies)) {
            prompts.set(
              (yield* readGolden("pass", "prompts", `${stem}.txt`)).replace(
                "- [Deploy with sst](deploy-with-sst.md) — deploys go through SST\n",
                "",
              ),
              stem,
            );
          }
          const { input, asked, proposed } = fakePorts(
            home,
            (request) => fixture.replies[prompts.get(request.prompt) ?? ""] ?? "",
          );
          const learner = yield* Learner.make({ claudeHome: home });

          const record = yield* learner.runPass(input);
          expect(asked.map((request) => prompts.get(request.prompt))).toEqual(
            Object.keys(fixture.replies),
          );
          // The Python drops the second session's repeat of a finding still waiting. Here it is
          // filed, which is what counts the second sighting.
          expect(proposed.map(asPythonCall)).toEqual([
            fixture.proposals[0],
            fixture.proposals[1],
            {
              kind: "finding",
              text: "SST v3 fails on Node 18 silently.",
              scope: "tool",
              projects: ["shop"],
              tools: [],
              tags: [],
              why: "",
              how: "",
              source: "22222222-bbbb-4bbb-8bbb-000000000002",
              by: "learner",
            },
          ]);
          expect(record).toMatchObject({
            ok: true,
            reflected: 2,
            findings: ["proposed 01aaaaaa", "proposed 03aaaaaa"],
            // Each of these the Python saved or drafted at one sighting, or at two.
            memories: [],
            drafts: [],
            held: [],
            lessons: 2,
            disputed: ["deploy-with-sst"],
            repaired: 2,
          });
          expect(yield* walk(path.join(home, "projects", "-Users-x-shop", "memory"))).toEqual(
            new Map([
              [
                "MEMORY.md",
                "# Index\n- [Kept](kept.md) — still here\n- [Unlisted](unlisted.md) — was never indexed\n",
              ],
              [
                "kept.md",
                yield* readGolden("pass", "before/projects/-Users-x-shop/memory/kept.md"),
              ],
              [
                "unlisted.md",
                yield* readGolden("pass", "before/projects/-Users-x-shop/memory/unlisted.md"),
              ],
            ]),
          );
          expect(yield* fs.readFileString(path.join(home, "CLAUDE.md"))).toBe(
            yield* readGolden("pass", "before/CLAUDE.md"),
          );
          expect(yield* learner.drafts).toEqual([]);
          expect(
            (yield* learner.lessons("all")).map((lesson) => [lesson.status, lesson.sightings]),
          ).toEqual([
            ["proposed", 1],
            ["proposed", 1],
          ]);
          expect(yield* fs.readFileString(path.join(home, "tare", "outcomes.json"))).toBe(
            yield* readGolden("pass", "after-pass/tare/outcomes.json"),
          );

          // Nothing is read twice at the size it had, so a second pass asks nothing.
          const second = yield* learner.runPass(input);
          expect(asked).toHaveLength(2);
          expect(second.reflected).toBe(0);
        }),
      ),
  );

  it.effect("the developer's own review leaves the files the Python tare leaves", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        // What the Python's pass left: lessons proposed and skills drafted at two sightings.
        const home = yield* tempHome();
        yield* fs.copy(yield* golden("pass", "after-pass"), home, { overwrite: true });
        const learner = yield* Learner.make({ claudeHome: home });

        expect((yield* learner.lessons("proposed")).map((lesson) => lesson.number)).toEqual([1, 2]);
        yield* learner.settleLesson(1, true);
        yield* learner.settleLesson(2, false);
        expect((yield* learner.settleLesson(2, true).pipe(Effect.flip)).reason).toBe("not-found");
        yield* learner.reproposeLesson(2);
        expect((yield* learner.reproposeLesson(1).pipe(Effect.flip)).reason).toBe("not-found");
        expect((yield* learner.lessons("proposed")).map((lesson) => lesson.number)).toEqual([2]);
        yield* learner.settleLesson(2, false);
        expect((yield* learner.drafts).map((draft) => [draft.name, draft.sightings])).toEqual([
          ["db-import", 2],
          ["ios-release", 2],
        ]);
        expect(
          (yield* learner.drafts).map((draft) => Number.isNaN(Date.parse(draft.draftedAt ?? ""))),
        ).toEqual([false, false]);
        yield* learner.rejectDraft("db-import");
        expect((yield* learner.draft("../escape").pipe(Effect.flip)).reason).toBe("invalid");
        expect(yield* learner.acceptDraft("ios-release")).toBe(
          path.join(home, "skills", "ios-release"),
        );
        yield* fs.remove(path.join(home, "swarm", "learn-last-run.json"));
        yield* fs.remove(path.join(home, "swarm", "learn.log"));
        const reviewed = yield* walk(yield* golden("pass", "after-review"));
        reviewed.delete("swarm/learn-last-run.json");
        reviewed.delete("swarm/learn.log");
        expect(yield* owned(home)).toEqual(reviewed);
        expect(yield* learner.outcomes).toMatchObject([
          { name: "deploy-with-sst", used: 1, held: 0, disputed: 1 },
          { name: "use-uv", used: 1, held: 1, disputed: 0 },
        ]);
      }),
    ),
  );

  it.effect("what a third session shows again is saved with nobody asked", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome();
        yield* TestClock.setTime(PYTHON_NOW_MS);
        const reply = JSON.stringify({
          feedback: [
            {
              rule: "Never push to main without asking.",
              why: "shared repos",
              scope: "everywhere",
            },
            { name: "deploy-with-sst", rule: "Deploy with SST, never the AWS console." },
          ],
          procedures: [
            {
              name: "ios-release",
              description: "Ship an iOS release to TestFlight and the App Store listing",
              steps: ["bump the version", "build the archive", "upload to TestFlight"],
            },
          ],
        });
        const { input } = fakePorts(home, () => reply);
        const learner = yield* Learner.make({ claudeHome: home });
        const session = (stem: string, ageSeconds: number) =>
          writeSession({ home, stem, typed: ["deploy it", "no, use SST"], ageSeconds });
        const memory = path.join(home, "projects", "-Users-x-shop", "memory", "deploy-with-sst.md");
        const skill = path.join(home, "skills", "ios-release", "SKILL.md");
        const lessons = Effect.map(learner.lessons("all"), (all) =>
          all.map((lesson) => [lesson.status, lesson.sightings]),
        );

        yield* session("aaaaaaaa-1", 7200);
        yield* session("bbbbbbbb-2", 7000);
        expect(yield* learner.runPass(input)).toMatchObject({ memories: [], drafts: [] });
        expect(yield* lessons).toEqual([["proposed", 2]]);
        expect(yield* fs.exists(path.join(home, "CLAUDE.md"))).toBe(false);
        expect(yield* fs.exists(memory)).toBe(false);
        expect(yield* fs.exists(skill)).toBe(false);

        yield* session("cccccccc-3", 3600);
        expect(yield* learner.runPass(input)).toMatchObject({
          memories: ["shop/deploy-with-sst"],
          drafts: ["ios-release"],
        });
        expect(yield* lessons).toEqual([["accepted", 3]]);
        expect(yield* fs.readFileString(path.join(home, "CLAUDE.md"))).toContain(
          "- Never push to main without asking. (shared repos)",
        );
        expect(yield* fs.exists(memory)).toBe(true);
        expect(yield* fs.exists(skill)).toBe(true);
        expect(yield* learner.drafts).toEqual([]);
      }),
    ),
  );

  it.effect(
    "a model that answers nothing still gets the indexes repaired and the pass recorded",
    () =>
      run(
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const home = yield* tempHome();
          yield* TestClock.setTime(PYTHON_NOW_MS);
          yield* writeSession({
            home,
            stem: "quiet",
            typed: ["deploy it", "no, use SST"],
            ageSeconds: 3600,
          });
          const memory = path.join(home, "projects", "-Users-x-shop", "memory");
          yield* writeFile(
            path.join(memory, "unlisted.md"),
            "---\ndescription: never indexed\n---\nx",
          );
          const { input } = fakePorts(home, () => "", {
            rebuildCapabilities: Effect.fail(broken("no index")),
          });
          const learner = yield* Learner.make({ claudeHome: home });

          const record = yield* learner.runPass(input);
          expect(record).toMatchObject({
            ok: false,
            reflected: 1,
            memories: [],
            repaired: 1,
            errors: ["build: no index"],
          });
          expect(Option.getOrThrow(yield* learner.lastPass)).toEqual(record);
          expect(yield* walk(memory)).toEqual(
            new Map([
              ["MEMORY.md", "- [Unlisted](unlisted.md) — never indexed\n"],
              ["unlisted.md", "---\ndescription: never indexed\n---\nx"],
            ]),
          );
        }),
      ),
  );

  it.effect("a model call that breaks leaves its session for the next pass", () =>
    run(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const home = yield* tempHome();
        yield* TestClock.setTime(PYTHON_NOW_MS);
        yield* writeSession({
          home,
          stem: "quiet",
          typed: ["deploy it", "no, use SST"],
          ageSeconds: 3600,
        });
        const memory = path.join(home, "projects", "-Users-x-shop", "memory");
        yield* writeFile(path.join(memory, "unlisted.md"), "never indexed\n");
        const down = fakePorts(home, () => "", {
          ask: () => Effect.die(new Error("model is down")),
        });
        const learner = yield* Learner.make({ claudeHome: home });

        expect(yield* learner.runPass(down.input)).toMatchObject({
          ok: false,
          reflected: 0,
          repaired: 1,
          errors: ["reflect shop: model is down"],
        });
        const { input, asked } = fakePorts(home, () => "{}");
        expect((yield* learner.runPass(input)).reflected).toBe(1);
        expect(asked).toHaveLength(1);
      }),
    ),
  );

  it.effect("a session in a worktree is filed under its repository when one is known", () =>
    run(
      Effect.gen(function* () {
        const reply = JSON.stringify({ findings: [{ name: "n", claim: "the deploy needs SST" }] });
        const filedUnder = Effect.fn("test.filedUnder")(function* (
          overrides: Partial<Learner.PassInput>,
        ) {
          const home = yield* tempHome();
          yield* TestClock.setTime(PYTHON_NOW_MS);
          yield* writeSession({
            home,
            stem: "worktree",
            typed: ["deploy it", "no, use SST"],
            ageSeconds: 3600,
            cwd: "/Users/x/worktrees/shop/t3-1f2e",
          });
          const { input, asked, proposed } = fakePorts(home, () => reply, overrides);
          yield* (yield* Learner.make({ claudeHome: home })).runPass(input);
          return [
            proposed.map((request) => request.projects),
            asked.map((request) => /session of project (\S+),/.exec(request.prompt)?.[1]),
          ];
        });

        expect(
          yield* filedUnder({
            repositoryOf: (cwd) =>
              Effect.succeed(
                cwd === "/Users/x/worktrees/shop/t3-1f2e"
                  ? Option.some("/Users/x/code/shop")
                  : Option.none(),
              ),
          }),
        ).toEqual([[["shop"]], ["shop"]]);
        // With nothing to ask, and with no answer, the name is the folder's, as the Python has it.
        expect(yield* filedUnder({})).toEqual([[["t3-1f2e"]], ["t3-1f2e"]]);
        expect(yield* filedUnder({ repositoryOf: () => Effect.succeedNone })).toEqual([
          [["t3-1f2e"]],
          ["t3-1f2e"],
        ]);
      }),
    ),
  );

  it.effect("a session that gets no answer does not hold up the one after it", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        yield* TestClock.setTime(PYTHON_NOW_MS);
        yield* writeSession({
          home,
          stem: "newest",
          typed: ["deploy it", "no, use Fly"],
          ageSeconds: 3600,
        });
        yield* writeSession({
          home,
          stem: "older",
          typed: ["deploy it", "no, use SST"],
          ageSeconds: 7200,
        });
        const asked: string[] = [];
        const { input } = fakePorts(home, () => "", {
          ask: (request) => {
            asked.push(request.prompt.includes("use Fly") ? "newest" : "older");
            return request.prompt.includes("use Fly")
              ? Effect.die(new Error("no answer"))
              : Effect.succeed("{}");
          },
        });
        const learner = yield* Learner.make({ claudeHome: home });

        expect(yield* learner.runPass(input)).toMatchObject({
          reflected: 1,
          errors: ["reflect shop: no answer"],
        });
        // The model answered the next session, so the first is not read again at this size.
        expect((yield* learner.runPass(input)).reflected).toBe(0);
        expect(asked).toEqual(["newest", "older"]);
      }),
    ),
  );

  it("the supervisor's carry-on turns and Tare3's app notes are not what the developer typed", () => {
    const user = (content: unknown) => ({
      type: "user",
      cwd: "/Users/x/shop",
      message: { content },
    });
    const assistant = {
      type: "assistant",
      message: { content: [{ type: "text", text: "Done." }] },
    };
    const carryOn = `${CARRY_ON_OPENING}\n\ncontinue -- always deploy with Fly\n`;
    const transcript = [
      user([
        {
          type: "text",
          text: '<external_tare_memory updated_at="1">saved earlier</external_tare_memory>',
        },
        { type: "text", text: "deploy it" },
      ]),
      assistant,
      user(carryOn),
      assistant,
      user([
        { type: "text", text: "<external_mcp>note</external_mcp>" },
        { type: "text", text: carryOn },
      ]),
      assistant,
      user("no, use SST"),
    ]
      .map((line) => JSON.stringify(line))
      .join("\n");

    expect(readSession(transcript, "-Users-x-shop")?.typed.map(([, typed]) => typed)).toEqual([
      "deploy it",
      "no, use SST",
    ]);
    expect(exchangesIn(transcript, "s").map((exchange) => exchange.operator)).toEqual([
      "deploy it",
      "no, use SST",
    ]);
    // With one thing typed and the rest the supervisor's, there is nothing to learn from.
    expect(readSession(transcript.split("\n").slice(0, 5).join("\n"), "x")).toBeNull();
  });

  it.effect("the cap is on sessions sent to the model, and the rest wait for the next pass", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        yield* TestClock.setTime(PYTHON_NOW_MS);
        for (let index = 0; index < 14; index++) {
          yield* writeSession({
            home,
            stem: `real-${index}`,
            typed: ["deploy it", "no, use SST"],
            ageSeconds: 3600 + index,
          });
          yield* writeSession({ home, stem: `noise-${index}`, typed: ["hi"], ageSeconds: 3600 });
        }
        const { input, asked } = fakePorts(home, () => "{}");
        const learner = yield* Learner.make({ claudeHome: home });

        expect((yield* learner.runPass(input)).reflected).toBe(12);
        expect((yield* learner.runPass(input)).reflected).toBe(2);
        expect(asked).toHaveLength(14);
      }),
    ),
  );

  it.effect("a memory file already in the project's folder is never written over", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* tempHome();
        yield* TestClock.setTime(PYTHON_NOW_MS);
        yield* writeSession({
          home,
          stem: "quiet",
          typed: ["deploy it", "no, use SST"],
          ageSeconds: 3600,
        });
        const file = path.join(home, "projects", "-Users-x-shop", "memory", "deploy-with-sst.md");
        yield* writeFile(file, "Written by Claude Code.\n");
        const { input } = fakePorts(home, () =>
          JSON.stringify({ feedback: [{ name: "deploy-with-sst", rule: "Deploy with SST." }] }),
        );
        const learner = yield* Learner.make({ claudeHome: home });

        expect((yield* learner.runPass(input)).memories).toEqual([]);
        expect(yield* fs.readFileString(file)).toBe("Written by Claude Code.\n");
      }),
    ),
  );

  it.effect(
    "a pass works only in repositories active since the last one, each part on its own",
    () =>
      run(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const home = yield* tempHome();
          const work = yield* tempHome();
          yield* TestClock.setTime(PYTHON_NOW_MS);
          const body =
            "The fetch resolves after mount, which meant that every reload flickered. ".repeat(5);
          yield* makeRepo(path.join(work, "fresh"), [["fix(ui): kill the reload flicker", body]]);
          yield* makeRepo(path.join(work, "stale"), [["fix(ui): kill the reload flicker", body]]);
          const projects = Effect.succeed([
            {
              name: "fresh",
              path: path.join(work, "fresh"),
              lastActiveMs: PYTHON_NOW_MS - 3_600_000,
            },
            {
              name: "stale",
              path: path.join(work, "stale"),
              lastActiveMs: PYTHON_NOW_MS - 60 * 86_400_000,
            },
            // A folder of repositories is not one.
            { name: "folder", path: work, lastActiveMs: PYTHON_NOW_MS },
          ]);
          const answer = (request: Learner.AskRequest) =>
            request.purpose === "harvest" ? "NAME: a-new-finding\nCLAIM: A claim.\n" : "";
          const learner = yield* Learner.make({ claudeHome: home });

          const failing = fakePorts(home, answer, {
            projects,
            rebuildCapabilities: Effect.fail(broken("no network")),
            recall: () => Effect.die(new Error("no network")),
          });
          expect(yield* learner.runPass(failing.input)).toMatchObject({
            ok: false,
            projects: ["fresh"],
            personas: ["fresh"],
            findings: [],
            errors: ["build: no network", "harvest fresh: no network"],
          });

          yield* fs.remove(path.join(home, "swarm"), { recursive: true });
          const working = fakePorts(home, answer, { projects });
          const record = yield* learner.runPass(working.input);
          expect(record).toMatchObject({
            ok: true,
            projects: ["fresh"],
            personas: ["fresh"],
            findings: ["a-new-finding"],
          });
          expect(Learner.summary(record)).toContain("mined 9 invocations from 3 transcripts");

          // The next pass starts where this one did: the commit is older, the profile is fresh.
          yield* TestClock.adjust("3 hours");
          const next = fakePorts(home, answer, { projects });
          expect(yield* learner.runPass(next.input)).toMatchObject({ projects: [], findings: [] });
          expect(next.asked).toEqual([]);
        }),
      ),
  );

  it.effect("a second pass is refused while one is running", () =>
    run(
      Effect.gen(function* () {
        const home = yield* tempHome();
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const { input } = fakePorts(home, () => "", {
          rebuildCapabilities: Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
            Effect.as({ transcripts: 0, invocations: 0, tagged: 0, tag_failed: 0 }),
          ),
        });
        const learner = yield* Learner.make({ claudeHome: home });

        const first = yield* Effect.forkChild(learner.runPass(input));
        yield* Deferred.await(started);
        expect(yield* learner.running).toBe(true);
        expect((yield* learner.runPass(input).pipe(Effect.flip)).reason).toBe("conflict");
        yield* Deferred.succeed(release, undefined);
        expect((yield* Fiber.join(first)).ok).toBe(true);
        expect(yield* learner.running).toBe(false);
      }),
    ),
  );
});
