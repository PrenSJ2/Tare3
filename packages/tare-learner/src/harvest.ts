/**
 * Fix commits as findings (`tare/harvest.py`). A feature commit says what was built; a `fix:`
 * commit with a body says what was wrong and why, and only those are read. A harvested finding is
 * proposed with its commit as the source, so it is saved once `MEMORY_SIGHTINGS` commits or
 * sessions have taught the same thing, and a commit is harvested once.
 */
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { type Scope, SCOPES } from "@t3tools/tare-library/format";

import type { Ask, Known, Propose, Recall } from "./ports.ts";
import { alreadyKnown } from "./reflect.ts";
import { listDirectory } from "./state.ts";
import { flat, head, length, strip } from "./text.ts";

const HARVEST_TIMEOUT_SECONDS = 120;
const GIT_TIMEOUT = Duration.seconds(30);
const MIN_BODY_CHARS = 300;
const DEDUP_CANDIDATES = 8;

// `fix:` alone explains nothing, and feature commits have the longest bodies there are.
const FIX_SUBJECT = /^(fix|bugfix|hotfix)(?![\p{L}\p{N}_])/iu;
const CAUSAL =
  /(because|the cause|turned out|was actually|silently|root cause|meant that|which is why|the tell|red herring)/i;

export interface Candidate {
  /** The repository's folder name. */
  readonly repo: string;
  readonly sha: string;
  readonly subject: string;
  readonly body: string;
}

export interface Harvested {
  readonly candidate: Candidate;
  readonly name: string;
  readonly scope: Scope;
  readonly tools: ReadonlyArray<string>;
  readonly tags: ReadonlyArray<string>;
  readonly claim: string;
  readonly why: string;
  readonly apply: string;
  /** Why nothing was written, when nothing was. */
  readonly skipped: string;
}

export const harvestPrompt = (candidate: Candidate, existing: string) =>
  `You are extracting a durable engineering finding for a local knowledge base.

Below is a fix commit from a real repository, and the findings already in the
knowledge base that might already cover it.

Return a finding ONLY if the commit teaches something that would still be worth
knowing on a different day, in a different project. Return NONE otherwise.

Answer with exactly \`NONE\` when:
- the commit is routine (a typo, a version bump, a rename, a lint fix)
- what it teaches is already covered by one of the existing findings below,
  even if worded differently
- the lesson is specific to code that no longer exists

Otherwise answer with EXACTLY this shape and nothing else:

NAME: a-short-kebab-case-slug-stating-the-claim
SCOPE: universal | tool | project
TOOLS: comma,separated,or,empty
TAGS: comma,separated
CLAIM: one sentence stating what is true, in the present tense
WHY: two or three sentences on what goes wrong without it, using the concrete
detail from the commit
APPLY: one or two sentences on what to do instead

Rules for the finding:
- SCOPE is \`universal\` if it would hold in an unrelated codebase, \`tool\` if it
  is about a named tool's behaviour, \`project\` if it depends on this specific
  system.
- State a specific behaviour. A finding that could be printed on a poster
  ("test your code", "be careful with caches") is worthless -- return NONE
  rather than write one.
- Keep the concrete numbers and error strings from the commit. They are what
  make a finding recognisable when you hit the problem again.

--- EXISTING FINDINGS THAT MAY ALREADY COVER THIS ---
${existing}

--- COMMIT (${candidate.repo} ${candidate.sha}) ---
${candidate.subject}

${head(candidate.body, 4000)}
`;

/** Fix commits in one repository that explain their own cause, fullest first. */
export const candidates = Effect.fn("TareLearner.harvestCandidates")(function* (input: {
  readonly repo: string;
  /** Any date git reads. */
  readonly since: string;
  readonly limit: number;
}) {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const log = yield* spawner
    .string(
      ChildProcess.make(
        "git",
        ["-C", input.repo, "log", `--since=${input.since}`, "--format=%h%x00%s%x00%b%x01"],
        { stdin: "ignore", stderr: "ignore" },
      ),
    )
    .pipe(
      Effect.timeoutOption(GIT_TIMEOUT),
      Effect.map(Option.getOrElse(() => "")),
      Effect.orElseSucceed(() => ""),
    );
  const repo = path.basename(input.repo);
  return log
    .split("\x01")
    .flatMap((record): Candidate[] => {
      const [sha, subject, body] = strip(record).split("\x00");
      if (sha === undefined || subject === undefined || body === undefined) return [];
      if (!FIX_SUBJECT.test(subject)) return [];
      if (length(body) < MIN_BODY_CHARS || !CAUSAL.test(body)) return [];
      return [{ repo, sha, subject, body }];
    })
    .toSorted((a, b) => length(b.body) - length(a.body))
    .slice(0, input.limit);
});

const skip = (candidate: Candidate, skipped: string): Harvested => ({
  candidate,
  name: "",
  scope: "project",
  tools: [],
  tags: [],
  claim: "",
  why: "",
  apply: "",
  skipped,
});

/** The model's reply as a finding, or why there is none. A malformed reply is never guessed at. */
export const parseResponse = (reply: string, candidate: Candidate): Harvested => {
  const stripped = strip(reply);
  if (!stripped) return skip(candidate, "no answer");
  if (stripped.toUpperCase().startsWith("NONE")) return skip(candidate, "nothing durable to learn");
  // `[ \t]*`, not `\s*`: an empty `TOOLS:` must not swallow the `TAGS:` line after it.
  const field = (key: string) => {
    // No `m` flag: with it JavaScript also starts a line after `\r`, and `$` would end one.
    const found = new RegExp(`(?<![^\\n])${key}:[ \\t]*([\\s\\S]*?)(?=\\n[A-Z]+:|$)`).exec(
      stripped,
    );
    return found ? flat(found[1] ?? "") : "";
  };
  const list = (key: string) => field(key).split(",").map(strip).filter(Boolean);
  const name = field("NAME")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const claim = field("CLAIM");
  if (!name || !claim) return skip(candidate, "unparseable answer");
  const scope = field("SCOPE").toLowerCase();
  return {
    candidate,
    name,
    scope: SCOPES.find((known) => known === scope) ?? "project",
    tools: list("TOOLS"),
    tags: list("TAGS"),
    claim,
    why: field("WHY"),
    apply: field("APPLY"),
    skipped: "",
  };
};

/**
 * Whether a kept finding records this commit as its source (`source: repo@sha`). Two findings
 * from one commit is a call for a person, not for an unattended harvest.
 */
const alreadyHarvested = Effect.fn("TareLearner.alreadyHarvested")(function* (
  findings: string,
  candidate: Candidate,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const marker = `${candidate.repo}@${candidate.sha}`;
  for (const name of yield* listDirectory(findings)) {
    if (!name.endsWith(".md")) continue;
    const written = yield* fs
      .readFileString(path.join(findings, name))
      .pipe(Effect.orElseSucceed(() => ""));
    if (written.includes(marker)) return true;
  }
  return false;
});

interface HarvestPorts {
  readonly claudeHome: string;
  /** The repository's folder: where a proposal's files and commit are read. */
  readonly repo: string;
  readonly ask: Ask;
  readonly recall: Recall;
  readonly propose: Propose;
  readonly known: Known;
}

/** Read each commit, and propose the finding it teaches unless a guard holds it back. */
export const harvestCommits = Effect.fn("TareLearner.harvestCommits")(function* (
  input: HarvestPorts & { readonly commits: ReadonlyArray<Candidate> },
) {
  const path = yield* Path.Path;
  const findings = path.join(input.claudeHome, "brain", "findings");
  const results: Harvested[] = [];
  for (const candidate of input.commits) {
    const covering = yield* input.recall(
      `${candidate.subject} ${head(candidate.body, 400)}`,
      DEDUP_CANDIDATES,
    );
    const existing =
      covering.map((found) => `- ${found.name}: ${head(found.summary, 160)}`).join("\n") ||
      "(none)";
    const parsed = parseResponse(
      yield* input.ask({
        purpose: "harvest",
        prompt: harvestPrompt(candidate, existing),
        timeoutSeconds: HARVEST_TIMEOUT_SECONDS,
        cwd: null,
      }),
      candidate,
    );
    if (parsed.skipped) {
      results.push(parsed);
      continue;
    }
    // The same-commit guards match on `repo@sha`.
    const source = `${candidate.repo}@${candidate.sha}`;
    const known = yield* input.known;
    const skipped =
      (yield* alreadyHarvested(findings, candidate)) || known.sources.includes(source)
        ? `${candidate.sha} already produced a finding`
        : alreadyKnown(parsed.claim, known, source)
          ? "memory already says this"
          : Option.isSome(
                yield* input.propose({
                  kind: "finding",
                  text: parsed.claim,
                  scope: parsed.scope,
                  projects: [candidate.repo],
                  tools: parsed.tools,
                  tags: parsed.tags,
                  why: parsed.why,
                  how: parsed.apply,
                  target: "",
                  source,
                  // The commit's own words are what the claim rests on.
                  excerpt: `${candidate.subject}\n${candidate.body}`,
                  by: "learner",
                  root: input.repo,
                }),
              )
            ? ""
            : "the proposal could not be filed";
    results.push({ ...parsed, skipped });
  }
  return results;
});

/** `harvest.harvest(..., apply=True)` for one repository. */
export const harvest = Effect.fn("TareLearner.harvest")(function* (
  input: HarvestPorts & { readonly since: string; readonly limit: number },
) {
  const commits = yield* candidates(input);
  return yield* harvestCommits({ ...input, commits });
});
