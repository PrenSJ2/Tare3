/**
 * How the developer works in a repository, learned from their own transcripts
 * (`swarm/persona.py`), for the supervisor that acts as them when autonomy is on. The profile is
 * a markdown file they can read and edit: a guess about a person has to be correctable by them.
 */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { utcIsoSeconds } from "@t3tools/tare-library/format";

import type { Ask } from "./ports.ts";
import { replaceFile } from "./state.ts";
import { head, strip, tail, text } from "./text.ts";
import { isAssistant, isTyped, messageText, transcriptLines } from "./transcript.ts";

const ASSISTANT_CHARS = 900;
const OPERATOR_CHARS = 1200;
const EXAMPLES_KEPT = 24;
const SUMMARY_SAMPLE = 120;
const EXCHANGE_LIMIT = 400;
const BUILD_TIMEOUT_SECONDS = 240;
/** Enough of a transcript to hold the first records, where a session says where it ran. */
const HEAD_BYTES = 256 * 1024;
const CWD_LINES = 50;

const MARKER_SUMMARY = "## How I work here";
const MARKER_EXAMPLES = "## What I actually said";

/** One stop, and the developer's answer to it. */
interface Exchange {
  readonly assistant: string;
  readonly operator: string;
  readonly session: string;
}

const exchangesIn = (content: string, session: string) => {
  const found: Exchange[] = [];
  let last = "";
  for (const line of transcriptLines(content)) {
    if (isAssistant(line)) {
      last = strip(messageText(line)) || last;
    } else if (line.type === "user") {
      const said = messageText(line);
      if (!isTyped(line, said)) continue;
      found.push({
        assistant: tail(last, ASSISTANT_CHARS),
        operator: head(strip(said), OPERATOR_CHARS),
        session,
      });
      last = "";
    }
  }
  return found;
};

const formatExchanges = (items: ReadonlyArray<Exchange>, assistantChars: number) =>
  items
    .map((exchange) => {
      const said = strip(tail(exchange.assistant, assistantChars)) || "(no assistant text)";
      return `ASSISTANT: ${said}\nDEVELOPER: ${exchange.operator}`;
    })
    .join("\n\n---\n\n");

const summaryPrompt = (repo: string, context: string, exchanges: string) =>
  `Below are real exchanges from one developer's Claude Code sessions in the repository ${repo}. Each shows what the assistant last said, then what the developer typed next.

Write a profile another agent will use to act AS this developer when they are away: deciding, when a session stops, whether to let it stop, what to type next, or when to leave it for the developer.

Cover, as short concrete bullets drawn from the evidence (quote their words where you can):
- How they talk: length, tone, typical phrasings.
- When they say "continue"/"do it" vs. when they push back, and what they push back on.
- What they ask for after work is "done": reviews, tests, cleanups, simplifications, docs, commits.
- What they care about in this codebase: conventions, quality bars, things they keep correcting.
- What they decide themselves and would never want decided for them.

No preamble. Markdown bullets under these headings: ### Voice, ### When they continue, ### When they push back, ### After "done", ### Standards here, ### Theirs to decide.

${context}
Exchanges, newest first:

${exchanges}
`;

const header = (input: {
  readonly name: string;
  readonly when: string;
  readonly count: number;
  readonly sessions: number;
}) => `# How ${input.name} is worked on -- autonomy profile

Built ${input.when} from ${input.count} of your replies in ${input.sessions} session(s) here.
**Edit this freely.** The supervisor reads it on every stop when autonomy is
on, and acts as the person it describes. Anything you add under "${MARKER_SUMMARY}"
is taken as a rule. \`swarm persona --rebuild\` regenerates it (your edits to
that section are kept only if you copy them somewhere first).

`;

const resolved = Effect.fn("TareLearner.resolvedRepo")(function* (repo: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const absolute = path.resolve(repo);
  return yield* fs.realPath(absolute).pipe(Effect.orElseSucceed(() => absolute));
});

/** `<home>/swarm/personas/<slug>.md`, the slug being the repository's resolved path. */
export const profilePath = Effect.fn("TareLearner.profilePath")(function* (
  claudeHome: string,
  repo: string,
) {
  const path = yield* Path.Path;
  const slug = (yield* resolved(repo)).replace(/^\/+|\/+$/g, "").replace(/[/.]/g, "-");
  return path.join(claudeHome, "swarm", "personas", `${slug}.md`);
});

/** The directory a session ran in, from its first record that says. */
const sessionCwd = Effect.fn("TareLearner.sessionCwd")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const opened = yield* fs.open(file, { flag: "r" });
  const bytes = yield* opened.readAlloc(HEAD_BYTES);
  const content = new TextDecoder().decode(Option.getOrElse(bytes, () => new Uint8Array()));
  for (const line of transcriptLines(content.split("\n").slice(0, CWD_LINES).join("\n"))) {
    if (text(line.cwd)) return text(line.cwd);
  }
  return "";
}, Effect.scoped);

/**
 * Every main-session transcript that ran inside `root`, newest first. Matched on the `cwd` each
 * records, not the folder's encoded name: a session started in a subdirectory or a worktree
 * under the repository belongs here too, and the encoding is lossy.
 */
const transcriptsFor = Effect.fn("TareLearner.transcriptsFor")(function* (
  claudeHome: string,
  root: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = path.join(claudeHome, "projects");
  const names = yield* fs
    .readDirectory(projects, { recursive: true })
    .pipe(Effect.orElseSucceed((): string[] => []));
  const found: Array<{ readonly file: string; readonly mtimeMs: number }> = [];
  for (const relative of names) {
    if (!relative.endsWith(".jsonl") || relative.split(path.sep).includes("subagents")) continue;
    const file = path.join(projects, relative);
    const cwd = yield* sessionCwd(file).pipe(Effect.orElseSucceed(() => ""));
    if (cwd !== root && !cwd.startsWith(`${root}${path.sep}`)) continue;
    const info = yield* fs.stat(file).pipe(Effect.option);
    if (Option.isNone(info)) continue;
    const mtimeMs = Option.match(info.value.mtime, {
      onNone: () => 0,
      onSome: (at) => at.getTime(),
    });
    found.push({ file, mtimeMs });
  }
  return found
    .toSorted((a, b) => b.mtimeMs - a.mtimeMs || (a.file < b.file ? 1 : -1))
    .map(({ file }) => file);
});

/** The developer's replies in this repository, newest first. */
const exchangesFor = Effect.fn("TareLearner.exchangesFor")(function* (
  claudeHome: string,
  root: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const collected: Exchange[] = [];
  for (const file of yield* transcriptsFor(claudeHome, root)) {
    const content = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
    collected.push(...exchangesIn(content, path.basename(file, ".jsonl")).toReversed());
    if (collected.length >= EXCHANGE_LIMIT) break;
  }
  return collected.slice(0, EXCHANGE_LIMIT);
});

/** The repository's own stated rules, when it has an instruction file. */
const repoContext = Effect.fn("TareLearner.repoContext")(function* (repo: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const name of ["CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md"]) {
    const rules = yield* fs.readFileString(path.join(repo, name)).pipe(Effect.option);
    if (Option.isSome(rules)) {
      return `The repository's ${name}:\n\n${head(rules.value, 6000)}\n\n`;
    }
  }
  return "";
});

/** Write the profile for `repo` and return its path. */
export const buildPersona = Effect.fn("TareLearner.buildPersona")(function* (input: {
  readonly claudeHome: string;
  readonly repo: string;
  readonly ask: Ask;
  /** False when there is no model to ask: the profile is written with its examples only. */
  readonly modelAvailable: boolean;
}) {
  const path = yield* Path.Path;
  const { claudeHome, repo } = input;
  const name = path.basename(repo);
  const items = yield* exchangesFor(claudeHome, yield* resolved(repo));
  const summary =
    items.length && input.modelAvailable
      ? strip(
          yield* input.ask({
            purpose: "persona",
            prompt: summaryPrompt(
              name,
              yield* repoContext(repo),
              formatExchanges(items.slice(0, SUMMARY_SAMPLE), 400),
            ),
            timeoutSeconds: BUILD_TIMEOUT_SECONDS,
            cwd: repo,
          }),
        )
      : "";
  const missing = !input.modelAvailable
    ? "no `claude` on PATH to write one._"
    : items.length
      ? "the summary call failed; the examples below still apply._"
      : "too few replies here to learn from._";
  const when = utcIsoSeconds(yield* Clock.currentTimeMillis).slice(0, 10);
  const file = yield* profilePath(claudeHome, repo);
  yield* replaceFile(
    file,
    [
      header({
        name,
        when,
        count: items.length,
        sessions: new Set(items.map((exchange) => exchange.session)).size,
      }),
      `${MARKER_SUMMARY}\n\n${summary || `_No summary yet -- ${missing}\n\nAdd your own rules here.`}\n\n`,
      `${MARKER_EXAMPLES}\n\nNewest first. The assistant's last words, then yours.\n\n`,
      formatExchanges(items.slice(0, EXAMPLES_KEPT), 300) ||
        "_None recorded in this repository yet._",
      "\n",
    ].join(""),
  );
  return file;
});
