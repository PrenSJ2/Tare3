/**
 * Learning from conversations (`tare/reflect.py`). A pass reads each main session gone quiet since
 * the last and asks one tool-less model call for three lists, usually empty: feedback (a project's
 * for its Claude Code memory folder, an "everywhere" rule a lesson), findings (proposed) and
 * procedures (a skill). Each is saved only once `MEMORY_SIGHTINGS` sessions have shown it.
 */
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { MEMORY_SIGHTINGS, screen } from "@t3tools/tare-library/autoKeep";
import { parseJsonObject, type Scope, SCOPES } from "@t3tools/tare-library/format";
import {
  REFLECT_PROMPT_SIGNATURE,
  TARE_PROMPT_SIGNATURES,
} from "@t3tools/tare-library/promptSignatures";

import { heldReasons, noteProcedure, procedureName } from "./drafts.ts";
import { writeFeedback } from "./feedbackMemory.ts";
import { proposeLesson, settleLesson } from "./lessons.ts";
import { indexLines, repairIndexes } from "./memoryIndex.ts";
import { observe } from "./outcomes.ts";
import type { Ask, Known, KnownMemory, Propose, RepositoryOf } from "./ports.ts";
import { listAt, listDirectory, objectAt, type ReflectStore } from "./state.ts";
import {
  failureText,
  flat,
  head,
  isObject,
  type Json,
  objects,
  splitLines,
  strings,
  strip,
  stripStart,
  tail,
  text,
} from "./text.ts";
import { isAssistant, messageText, transcriptLines, typedText } from "./transcript.ts";

// A session still going would be read half-way and then again.
const QUIET_MS = 30 * 60_000;
const MAX_SESSIONS = 12;
const MIN_TYPED = 2;
const DIGEST_CHARS = 16_000;
const ASSISTANT_CHARS = 700;
const TYPED_CHARS = 1500;
const REFLECT_TIMEOUT_SECONDS = 150;
export const SAME_CLAIM = 0.6;
// Sessions in a row that get no answer before the model is taken to be out.
const MODEL_OUT_AFTER = 2;

export const reflectPrompt = (input: {
  readonly project: string;
  readonly memoryIndex: string;
  readonly candidates: string;
  readonly digest: string;
}) => `${REFLECT_PROMPT_SIGNATURE} Do not use tools. Reply with ONE JSON object and nothing else.

Below is what a developer typed in one session of project ${input.project}, each reply after the end of what the assistant had just said. Pull out only what is worth remembering for FUTURE sessions. Most sessions teach nothing new: empty lists are the usual, right answer.

1. "feedback": the developer corrected how the assistant worked, or confirmed a non-obvious way of working ("no, always X", "stop doing Y", "yes, that approach is right"). Only what they actually said or plainly confirmed; never what the assistant decided by itself. Not one-off task instructions ("add a button") -- standing guidance. "scope" is "everywhere" only if they said it applies beyond this project; else "project".
2. "findings": a non-obvious cause or behaviour the session found and the developer accepted, that would cost time to rediscover (a tool's quirk, a misleading error, a hidden dependency). Not what is in the code or docs.
3. "procedures": a multi-step job (4+ steps) the developer had to walk the assistant through or that clearly recurs (a release, a deploy, a data import), written as steps another session could follow. If it matches one of the known candidates below, give that name in "matches".

Already remembered in this project (do not repeat these):
${input.memoryIndex}

Known procedure candidates:
${input.candidates}

The session:
${input.digest}

Reply exactly in this shape:
{"feedback": [{"name": "kebab-case", "description": "one line", "rule": "the guidance", "why": "the reason they gave or implied", "how": "when and how it applies", "scope": "project" | "everywhere", "kind": "correction" | "confirmation", "quote": "the developer's own words that showed it, verbatim, under 200 characters"}],
"findings": [{"name": "kebab-case", "claim": "...", "why": "...", "apply": "...", "scope": "universal" | "tool" | "project", "tools": ["..."], "tags": ["..."]}],
"procedures": [{"name": "kebab-case", "description": "when to use it", "steps": ["..."], "matches": ""}]}`;

export interface Session {
  readonly project: string;
  /** Where the session ran; `""` when the transcript did not say. */
  readonly cwd: string;
  /** What the assistant had just said, then what the developer typed. */
  readonly typed: ReadonlyArray<readonly [before: string, typed: string]>;
  readonly final: string;
}

/**
 * What the developer typed, each reply after what the assistant last said. Null for tare's own
 * model calls and for a session with too little typed to teach anything.
 */
export const readSession = (content: string, folderName: string): Session | null => {
  let cwd = "";
  let last = "";
  const typed: Array<readonly [string, string]> = [];
  for (const line of transcriptLines(content)) {
    cwd ||= text(line.cwd);
    if (isAssistant(line)) {
      last = strip(messageText(line)) || last;
    } else if (line.type === "user") {
      const said = typedText(line);
      if (!strip(said)) continue;
      if (!typed.length && TARE_PROMPT_SIGNATURES.some((own) => stripStart(said).startsWith(own))) {
        return null;
      }
      typed.push([tail(last, ASSISTANT_CHARS), head(strip(said), TYPED_CHARS)]);
      last = "";
    }
  }
  if (typed.length < MIN_TYPED) return null;
  return { project: folderOf(cwd) ?? folderName, cwd, typed, final: tail(last, ASSISTANT_CHARS) };
};

const folderOf = (folder: string) => folder.split(/[\\/]+/).findLast(Boolean);

/**
 * The session under the name its repository's memory is filed under (`TareReceipts.projectName`):
 * named after the folder it ran in, a worktree's session would pass for a second project.
 */
const filedByRepository = Effect.fn("TareLearner.filedByRepository")(function* (
  session: Session,
  repositoryOf: RepositoryOf | undefined,
) {
  if (repositoryOf === undefined || !session.cwd) return session;
  const repository = Option.getOrUndefined(yield* repositoryOf(session.cwd));
  const project = repository === undefined ? undefined : folderOf(repository);
  return project === undefined || project === session.project ? session : { ...session, project };
});

/** The replies with their context. When it is long the end is kept: corrections settle late. */
export const digest = (session: Session) => {
  const parts = session.typed.map(
    ([before, typed]) => `${before ? `ASSISTANT: ${before}\n` : ""}DEVELOPER: ${typed}`,
  );
  if (session.final) parts.push(`ASSISTANT (last): ${session.final}`);
  const whole = parts.join("\n\n");
  const kept = tail(whole, DIGEST_CHARS);
  return kept === whole ? whole : `...\n${kept}`;
};

/** `reflect._object`: the reply's JSON object, or nothing learned. */
const parseReply = (reply: string): Json => {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  return (start < 0 || end <= start ? null : parseJsonObject(reply.slice(start, end + 1))) ?? {};
};

interface QuietSession {
  readonly file: string;
  readonly folder: string;
  readonly folderName: string;
  readonly stem: string;
  readonly size: number;
  readonly mtimeMs: number;
}

/**
 * Main transcripts written since `sinceMs`, quiet for half an hour and not yet read at their
 * size, newest first. Not capped: most are tare's own calls or one-line runs.
 */
const quietSessions = Effect.fn("TareLearner.quietSessions")(function* (input: {
  readonly claudeHome: string;
  readonly sinceMs: number;
  readonly nowMs: number;
  readonly seen: Json;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = path.join(input.claudeHome, "projects");
  const found: QuietSession[] = [];
  for (const folderName of yield* listDirectory(projects)) {
    const folder = path.join(projects, folderName);
    for (const name of yield* listDirectory(folder)) {
      if (!name.endsWith(".jsonl")) continue;
      const file = path.join(folder, name);
      const info = yield* fs.stat(file).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "File") continue;
      const mtimeMs = Option.match(info.value.mtime, {
        onNone: () => 0,
        onSome: (at) => at.getTime(),
      });
      if (mtimeMs < input.sinceMs || input.nowMs - mtimeMs < QUIET_MS) continue;
      const stem = name.slice(0, -".jsonl".length);
      const size = Number(info.value.size);
      if (input.seen[stem] === size) continue;
      found.push({ file, folder, folderName, stem, size, mtimeMs });
    }
  }
  return found.toSorted((a, b) => b.mtimeMs - a.mtimeMs || (a.file < b.file ? 1 : -1));
});

const claimWords = (value: string) =>
  new Set(value.toLowerCase().match(/[a-z0-9][a-z0-9_./~-]{2,}/g));

export const similar = (a: string, b: string) => {
  const left = claimWords(a);
  const right = claimWords(b);
  if (!left.size || !right.size) return 0;
  return left.intersection(right).size / Math.min(left.size, right.size);
};

const firstLine = (body: string) => splitLines(body).find((line) => strip(line)) ?? "";

/**
 * `proposals.duplicate_of` and `_rejected_before`: memory says this, or the developer said no. A
 * proposal still waiting is filed again from another session, where it counts as a sighting; only
 * the session that already raised it is turned away.
 */
export const alreadyKnown = (claim: string, known: KnownMemory, source: string) =>
  [
    ...known.entries.filter((entry) => !entry.superseded).map((entry) => firstLine(entry.body)),
    ...known.rejected,
  ].some((said) => similar(claim, said) >= SAME_CLAIM) ||
  known.pending.some(
    (card) => card.sources.includes(source) && similar(claim, card.text) >= SAME_CLAIM,
  );

/** Rules waiting for more sessions than this are dropped oldest first. */
const FEEDBACK_KEPT = 200;

/**
 * Count `session` giving a project this feedback. The item to write, as the session that made it
 * `MEMORY_SIGHTINGS` worded it, or null while it waits. Counted in `reflect.json` and not as a
 * proposal: kept, a proposal becomes a finding in the brain, and this belongs in the project's
 * Claude Code memory folder, which every session there loads.
 */
const noteFeedback = (state: Json, item: Json, project: string, session: string) => {
  const rule = flat(item.rule);
  if (!rule) return null;
  const waiting = listAt(state, "feedback");
  const at = waiting.findIndex(
    (raw) =>
      isObject(raw) && raw.project === project && similar(rule, text(raw.rule)) >= SAME_CLAIM,
  );
  const held = at < 0 ? undefined : waiting.splice(at, 1)[0];
  const sessions = [...new Set([...(isObject(held) ? strings(held.sessions) : []), session])];
  // One the screen stops is never written: nothing lists it for the developer to pass.
  if (
    sessions.length >= MEMORY_SIGHTINGS &&
    screen([rule, text(item.why), text(item.how), text(item.quote)]) === null
  ) {
    return item;
  }
  waiting.push({ project, rule, sessions });
  waiting.splice(0, waiting.length - FEEDBACK_KEPT);
  return null;
};

const knownScope = (value: unknown): Scope => {
  const scope = (text(value) || "project").toLowerCase();
  return SCOPES.find((known) => known === scope) ?? "project";
};

const trimmed = (value: unknown) =>
  (Array.isArray(value) ? value : []).map((item) => strip(text(item))).filter(Boolean);

/**
 * A finding drawn from a session, filed as a proposal: it would be injected into prompts, so it
 * is never written straight to disk. The proposal's short id.
 */
const proposeFinding = Effect.fn("TareLearner.proposeFinding")(function* (input: {
  readonly item: Json;
  readonly project: string;
  readonly source: string;
  readonly root: string | null;
  readonly known: Known;
  readonly propose: Propose;
}) {
  const { item } = input;
  const claim = flat(item.claim);
  if (!claim || alreadyKnown(claim, yield* input.known, input.source)) return null;
  const id = yield* input.propose({
    kind: "finding",
    text: claim,
    scope: knownScope(item.scope),
    projects: [input.project],
    tools: trimmed(item.tools),
    tags: trimmed(item.tags),
    why: text(item.why),
    how: text(item.apply),
    target: "",
    source: input.source,
    excerpt: "",
    by: "learner",
    root: input.root,
  });
  return Option.isSome(id) ? id.value.slice(0, 8) : null;
});

export interface Reflection {
  /** Sessions sent to the model. */
  sessions: number;
  memories: string[];
  findings: string[];
  drafts: string[];
  lessons: number;
  /** Entries injected into a session the developer then corrected. */
  disputed: string[];
  /** Candidates the gate held back from becoming a draft. */
  held: string[];
  repaired: number;
  errors: string[];
}

export interface ReflectInput {
  readonly claudeHome: string;
  readonly store: ReflectStore;
  readonly sinceMs: number;
  readonly ask: Ask;
  readonly propose: Propose;
  readonly known: Known;
  /** Absent, a session's project is the folder it ran in, as the Python names it. */
  readonly repositoryOf?: RepositoryOf;
}

/** Keep what one session's reply taught, in the order the Python does. */
const learnFrom = Effect.fn("TareLearner.learnFrom")(function* (
  input: ReflectInput,
  out: Reflection,
  state: Json,
  quiet: QuietSession,
  session: Session,
  reply: Json,
) {
  const path = yield* Path.Path;
  const { claudeHome, known, propose } = input;
  const root = session.cwd || null;
  const source = quiet.stem.slice(0, 8);
  const feedback = objects(reply.feedback);
  const followed = yield* observe({
    claudeHome,
    sessionId: quiet.stem,
    corrections: feedback.filter((item) => (text(item.kind) || "correction") !== "confirmation"),
    known,
    propose,
    root,
  }).pipe(
    // Outcomes are a signal, never the reason a session teaches nothing.
    Effect.catch((error) =>
      Effect.sync(() => {
        out.errors.push(`outcomes: ${failureText(error)}`);
        return { disputed: [] as string[] };
      }),
    ),
  );
  out.disputed.push(...followed.disputed);
  for (const item of feedback) {
    if (text(item.scope).toLowerCase() === "everywhere") {
      const noted = proposeLesson(state, item, session.project, source);
      if (noted?.added) out.lessons += 1;
      // One the screen stops stays proposed, for the developer to settle.
      if (
        noted &&
        noted.lesson.sightings >= MEMORY_SIGHTINGS &&
        screen([noted.lesson.rule, noted.lesson.why]) === null
      ) {
        yield* settleLesson(claudeHome, state, noted.lesson.number, true);
      }
      continue;
    }
    const due = noteFeedback(state, item, session.project, quiet.stem);
    if (due === null) continue;
    const written = yield* writeFeedback(path.join(quiet.folder, "memory"), due, quiet.stem);
    if (written) out.memories.push(`${session.project}/${written}`);
  }
  for (const item of objects(reply.findings)) {
    const proposed = yield* proposeFinding({
      item,
      project: session.project,
      source: quiet.stem,
      root,
      known,
      propose,
    });
    if (proposed) out.findings.push(`proposed ${proposed}`);
  }
  for (const item of objects(reply.procedures)) {
    const drafted = yield* noteProcedure(claudeHome, state, item, session.project, source);
    if (drafted) out.drafts.push(drafted);
    else if (heldReasons(state, procedureName(item)).length) out.held.push(procedureName(item));
  }
});

/** Read the sessions that went quiet since `sinceMs` and keep what they taught. */
export const reflect = Effect.fn("TareLearner.reflect")(function* (input: ReflectInput) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { claudeHome, store } = input;
  const out: Reflection = {
    sessions: 0,
    memories: [],
    findings: [],
    drafts: [],
    lessons: 0,
    disputed: [],
    held: [],
    repaired: 0,
    errors: [],
  };
  const before = yield* store.read;
  const candidates =
    Object.entries(isObject(before.procedures) ? before.procedures : {})
      .map(([name, entry]) => `- ${name}: ${isObject(entry) ? text(entry.description) : ""}`)
      .join("\n") || "(none)";

  // Sizes noted for sessions that taught nothing are saved with the next session's state.
  const noted = new Map<string, number | null>();
  const note = (state: Json) => {
    const seen = objectAt(state, "seen");
    for (const [stem, size] of noted) {
      if (size === null) delete seen[stem];
      else seen[stem] = size;
    }
    noted.clear();
  };

  const quiet = yield* quietSessions({
    claudeHome,
    sinceMs: input.sinceMs,
    nowMs: yield* Clock.currentTimeMillis,
    seen: isObject(before.seen) ? before.seen : {},
  });
  const unanswered: QuietSession[] = [];
  for (const file of quiet) {
    const content = yield* fs.readFileString(file.file).pipe(Effect.option);
    const read = Option.isSome(content) ? readSession(content.value, file.folderName) : null;
    // Noise is never read again at this size.
    noted.set(file.stem, file.size);
    if (!read) continue;
    if (out.sessions >= MAX_SESSIONS) {
      noted.set(file.stem, null);
      break;
    }
    const session = yield* filedByRepository(read, input.repositoryOf);
    const answer = yield* input
      .ask({
        purpose: "reflect",
        prompt: reflectPrompt({
          project: session.project,
          memoryIndex: yield* indexLines(path.join(file.folder, "memory")),
          candidates,
          digest: digest(session),
        }),
        timeoutSeconds: REFLECT_TIMEOUT_SECONDS,
        cwd: null,
      })
      .pipe(
        Effect.asSome,
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.sync(() => {
                out.errors.push(`${session.project}: ${failureText(Cause.squash(cause))}`);
                return Option.none<string>();
              }),
        ),
      );
    // One session with no answer waits while the next is tried, so it cannot hold up the rest
    // on every pass. A second in a row means the model is out: both wait for the next pass.
    if (Option.isNone(answer)) {
      noted.delete(file.stem);
      unanswered.push(file);
      if (unanswered.length >= MODEL_OUT_AFTER) break;
      continue;
    }
    // The model answers, so the session before it is what failed: not read again at this size.
    for (const earlier of unanswered.splice(0)) noted.set(earlier.stem, earlier.size);
    out.sessions += 1;
    const reply = parseReply(answer.value);
    yield* store.modify((state) => {
      note(state);
      return learnFrom(input, out, state, file, session, reply).pipe(
        Effect.catchTags({
          PlatformError: (error) =>
            Effect.sync(() => {
              out.errors.push(`${session.project}: ${failureText(error)}`);
            }),
        }),
      );
    });
  }
  yield* store.modify((state) => Effect.sync(() => note(state)));
  out.repaired = yield* repairIndexes(claudeHome);
  return out;
});
