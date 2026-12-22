import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { git, makeRepo, readGolden, run, tempHome, writeFile } from "../test/support.ts";
import { type Candidate, candidates, harvest, parseResponse } from "./harvest.ts";

interface HarvestFixture {
  readonly commits: ReadonlyArray<readonly [string, string]>;
  readonly reply: string;
  readonly name: string;
  readonly recalled: { readonly name: string; readonly summary: string };
}

const candidate: Candidate = { repo: "proj", sha: "abc1234", subject: "fix: x", body: "y" };

describe("harvest", () => {
  it.effect("a fix commit that explains itself becomes the finding the Python tare writes", () =>
    run(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const fixture = JSON.parse(yield* readGolden("harvest", "expected.json")) as HarvestFixture;
        const home = yield* tempHome();
        const repo = path.join(yield* tempHome(), "proj");
        yield* makeRepo(repo, fixture.commits);
        const byHand = path.join(home, "brain", "findings", "by-hand.md");
        yield* writeFile(byHand, "---\nname: by-hand\n---\n\nHand written.\n");

        // Of the fixture's commits only one is a fix that says why.
        const offered = yield* candidates({ repo, since: "2020-01-01", limit: 5 });
        expect(offered.map((commit) => commit.subject)).toEqual([fixture.commits[0]?.[0]]);
        const sha = yield* git(repo, "log", "-1", "--format=%h", "HEAD~4");
        expect(offered[0]?.sha).toBe(sha);

        const prompts: string[] = [];
        const input = {
          claudeHome: home,
          repo,
          since: "2020-01-01",
          limit: 5,
          recall: () => Effect.succeed([fixture.recalled]),
        };
        const ask = (reply: string) => (request: { readonly prompt: string }) =>
          Effect.sync(() => {
            prompts.push(request.prompt);
            return reply;
          });
        const written = path.join(home, "brain", "findings", `${fixture.name}.md`);

        // A name already taken is skipped: a finding refined by hand is never rewritten.
        const taken = yield* harvest({
          ...input,
          ask: ask(fixture.reply.replace(/^NAME:.*$/m, "NAME: by-hand")),
        });
        expect(taken.map((found) => found.skipped)).toEqual([
          "a finding named by-hand already exists",
        ]);
        expect(yield* fs.readFileString(byHand)).toBe("---\nname: by-hand\n---\n\nHand written.\n");

        const first = yield* harvest({ ...input, ask: ask(fixture.reply) });
        expect(first.map((found) => [found.name, found.skipped])).toEqual([[fixture.name, ""]]);
        expect(prompts.at(-1)).toBe(
          (yield* readGolden("harvest", "prompt.txt")).replaceAll("@SHA@", sha),
        );
        expect(yield* fs.readFileString(written)).toBe(
          (yield* readGolden("harvest", "finding.md")).replaceAll("@SHA@", sha),
        );

        // A commit is harvested once, whatever the model calls its finding the next time.
        const again = yield* harvest({
          ...input,
          ask: ask(fixture.reply.replace(/^NAME:.*$/m, "NAME: another-name")),
        });
        expect(again.map((found) => found.skipped)).toEqual([`${sha} already produced a finding`]);
        expect(yield* candidates({ repo: home, since: "2020-01-01", limit: 5 })).toEqual([]);
      }),
    ),
  );

  it.each([
    ["NONE", "nothing durable to learn"],
    ["none of this is durable", "nothing durable to learn"],
    ["   ", "no answer"],
    // Python counts these two as whitespace; JavaScript's `\s` does not.
    ["\u0085 \u001c", "no answer"],
    ["SCOPE: universal\nCLAIM: something", "unparseable answer"],
    ["NAME: x", "unparseable answer"],
  ])("the reply %j writes nothing: %s", (reply, skipped) => {
    expect(parseResponse(reply, candidate).skipped).toBe(skipped);
  });

  it("a reply's fields are read one line at a time, into a name that is safe as a file", () => {
    expect(
      parseResponse(
        "NAME: A Thing! That/Broke\nSCOPE: galactic\nTOOLS:\nTAGS: guards,scanning\nCLAIM: A claim\n  about a thing.\n",
        candidate,
      ),
    ).toMatchObject({
      name: "a-thing-that-broke",
      scope: "project",
      // An empty TOOLS line must not swallow the TAGS line after it.
      tools: [],
      tags: ["guards", "scanning"],
      claim: "A claim about a thing.",
      skipped: "",
    });
  });
});
