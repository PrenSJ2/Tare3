/**
 * The You pass: what the developer does in every project, learned from what they typed across
 * all of them. One model call reads sessions from several projects and names traits; one is
 * proposed only when words typed in two projects and `MEMORY_SIGHTINGS` sessions show it. Tare3's
 * own: the Python has no such pass, so it keeps its own state (`swarm/you.json`), outside `runOnce`.
 */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { MEMORY_SIGHTINGS } from "@t3tools/tare-library/autoKeep";
import { parseJsonObject } from "@t3tools/tare-library/format";
import { isTarePrompt, YOU_PROMPT_SIGNATURE } from "@t3tools/tare-library/promptSignatures";
import { isThrowawayFolder } from "@t3tools/tare-library/you";

import type {
  KnownTraits,
  ProposeTrait,
  RepositoryOf,
  YouAsk,
  YouEvidence,
  YouTraitKind,
} from "./ports.ts";
import { SAME_CLAIM, similar } from "./reflect.ts";
import { listDirectory, readIfPresent, replaceFile } from "./state.ts";
import {
  flat,
  head,
  isObject,
  type Json,
  objects,
  pythonJsonIndent,
  strip,
  tail,
  text,
} from "./text.ts";
import { isAssistant, messageText, transcriptLines, typedText } from "./transcript.ts";

export type { KnownTraits, ProposeTrait, RepositoryOf, TraitRequest, YouAsk } from "./ports.ts";
export type { YouEvidence, YouTraitKind };

// A session still going would be read half-way and then again.
const QUIET_MS = 30 * 60_000;
export const MAX_SESSIONS = 12;
const MAX_CALLS = 3;
export const MAX_PROPOSALS = 5;
/** A session with one typed message is a script's call far more often than the developer's. */
const MIN_TYPED = 2;
const ASSISTANT_CHARS = 300;
const TYPED_CHARS = 1200;
const SESSION_CHARS = 6000;
const CALL_CHARS = 30_000;
const QUOTE_CHARS = 200;
/** Shorter than this, a quote ("no", "do it") is in every session and proves nothing. */
const MIN_QUOTE_CHARS = 12;
const TRAIT_CHARS = 300;
const QUOTES_PER_PROJECT = 2;
const MAX_LEADS = 40;
const LEAD_MS = 60 * 24 * 60 * 60_000;
/** Older than this a session is never read: how the developer works now is what is wanted. */
const WINDOW_MS = 90 * 24 * 60 * 60_000;
/** Calls in a row a session may go unanswered in before it is given up as read. */
const MAX_FAILURES = 2;
/** A session whose folder is gone and belongs to no known repository is looked at again this often. */
const UNPLACED_RETRY_MS = 7 * 24 * 60 * 60_000;
const MAX_KNOWN_SHOWN = 80;
/** A pass stops looking once it has this many sessions to choose from, or has read this much. */
const POOL_SESSIONS = 48;
const SCAN_BYTES = 256 * 1024 * 1024;
const MAX_TRANSCRIPT_BYTES = 32 * 1024 * 1024;
/** More of one project than a pass could pick is left for the next, so the pool spans projects. */
const POOL_PER_PROJECT = 6;

const KINDS: ReadonlyArray<YouTraitKind> = ["correction", "preference", "decision"];

/** A habit one project shows, with the checked quote that shows it. */
export interface FoundLead {
  readonly kind: YouTraitKind;
  readonly text: string;
  readonly project: string;
  readonly quote: string;
  readonly session: string;
}

/** A lead kept until enough sessions show the habit, or until it is too old to count. */
export interface YouLead extends FoundLead {
  /** When a pass last found it. */
  readonly atMs: number;
}

export interface YouLastRun {
  /** Unix seconds. */
  readonly startedAt: number;
  readonly sessionsRead: number;
  readonly proposed: number;
  readonly error: string | null;
  /** False when the last pass that asked a model got no answer at all. */
  readonly answered: boolean;
}

export interface YouState {
  /** The size each session was read at, was found to hold nothing, or was given up at. */
  readonly seen: Readonly<Record<string, number>>;
  /** Calls in a row that held the session and got no answer, in passes where another call did. */
  readonly failed: Readonly<Record<string, number>>;
  /** When a session was last found to belong to no repository tare can name. */
  readonly unplaced: Readonly<Record<string, number>>;
  readonly leads: ReadonlyArray<YouLead>;
  readonly last: YouLastRun | null;
}

const EMPTY_STATE: YouState = { seen: {}, failed: {}, unplaced: {}, leads: [], last: null };

const traitKind = (value: unknown) => KINDS.find((kind) => kind === text(value).toLowerCase());

const readLead = (raw: Json): YouLead | null => {
  const kind = traitKind(raw.kind);
  const lead = {
    text: text(raw.text),
    project: text(raw.project),
    quote: text(raw.quote),
    session: text(raw.session),
  };
  // A lead from before leads had an age starts its clock at the pass that reads it.
  const atMs = typeof raw.atMs === "number" ? raw.atMs : 0;
  return kind && lead.text && lead.project && lead.quote ? { kind, ...lead, atMs } : null;
};

const numbers = (raw: unknown): Record<string, number> =>
  Object.fromEntries(
    Object.entries(isObject(raw) ? raw : {}).filter(
      (entry): entry is [string, number] => typeof entry[1] === "number",
    ),
  );

const readLast = (raw: unknown): YouLastRun | null =>
  isObject(raw) && typeof raw.startedAt === "number"
    ? {
        startedAt: raw.startedAt,
        sessionsRead: typeof raw.sessionsRead === "number" ? raw.sessionsRead : 0,
        proposed: typeof raw.proposed === "number" ? raw.proposed : 0,
        error: typeof raw.error === "string" ? raw.error : null,
        answered: raw.answered !== false,
      }
    : null;

/** The state from the keys it has; anything unreadable is the state of a pass that never ran. */
const parseYouState = (content: string): YouState => {
  const raw = parseJsonObject(content);
  if (!raw) return EMPTY_STATE;
  return {
    seen: numbers(raw.seen),
    failed: numbers(raw.failed),
    unplaced: numbers(raw.unplaced),
    leads: objects(raw.leads).flatMap((item) => readLead(item) ?? []),
    last: readLast(raw.last),
  };
};

const statePath = Effect.fn("TareLearner.youStatePath")(function* (claudeHome: string) {
  return (yield* Path.Path).join(claudeHome, "swarm", "you.json");
});

export const readYouState = Effect.fn("TareLearner.readYouState")(function* (claudeHome: string) {
  const content = yield* readIfPresent(yield* statePath(claudeHome)).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  return parseYouState(Option.getOrElse(content, () => ""));
});

const writeYouState = Effect.fn("TareLearner.writeYouState")(function* (
  claudeHome: string,
  state: YouState,
) {
  yield* replaceFile(yield* statePath(claudeHome), `${pythonJsonIndent(state)}\n`);
});

/** What the developer typed in one session, each reply after what the assistant last said. */
export interface TypedSession {
  /** Where the session ran. */
  readonly cwd: string;
  readonly typed: ReadonlyArray<readonly [before: string, typed: string]>;
}

/**
 * A transcript as the pass reads it. Null for tare's own model calls, a session that never says
 * where it ran, and one with too little typed. The supervisor's carry-on messages and subagent
 * lines are no part of it (`typedText`), nor is a prompt of tare's own sent mid-session.
 */
export const readTypedSession = (content: string): TypedSession | null => {
  let cwd = "";
  let last = "";
  const typed: Array<readonly [string, string]> = [];
  let opened = false;
  for (const line of transcriptLines(content)) {
    cwd ||= text(line.cwd);
    if (isAssistant(line)) {
      last = strip(messageText(line)) || last;
    } else if (line.type === "user") {
      const said = strip(typedText(line));
      if (!said) continue;
      const own = isTarePrompt(said);
      if (own && !opened) return null;
      opened = true;
      if (!own) typed.push([tail(last, ASSISTANT_CHARS), head(said, TYPED_CHARS)]);
      last = "";
    }
  }
  return cwd && typed.length >= MIN_TYPED ? { cwd, typed } : null;
};

export interface YouSession extends TypedSession {
  readonly stem: string;
  /** The repository's name, the same for every worktree and subfolder of it. */
  readonly project: string;
  readonly size: number;
  readonly mtimeMs: number;
}

/**
 * At most `max` sessions, from as many projects as possible: the newest of each project, the
 * most recently active project first, then each project's next.
 */
export const pickSessions = <S extends { readonly project: string; readonly mtimeMs: number }>(
  pool: ReadonlyArray<S>,
  max = MAX_SESSIONS,
): ReadonlyArray<S> => {
  const byProject = new Map<string, S[]>();
  for (const session of pool.toSorted((a, b) => b.mtimeMs - a.mtimeMs)) {
    byProject.set(session.project, [...(byProject.get(session.project) ?? []), session]);
  }
  const queues = [...byProject.values()];
  const picked: S[] = [];
  for (let round = 0; picked.length < max && queues.some((q) => q.length > round); round++) {
    for (const queue of queues) {
      const next = queue[round];
      if (next !== undefined && picked.length < max) picked.push(next);
    }
  }
  return picked;
};

/** One session for the prompt. When it is long the end is kept: corrections settle late. */
const sessionDigest = (session: TypedSession) => {
  const whole = session.typed
    .map(([before, typed]) => `${before ? `ASSISTANT: ${before}\n` : ""}DEVELOPER: ${typed}`)
    .join("\n\n");
  const kept = tail(whole, SESSION_CHARS);
  return kept === whole ? whole : `...\n${kept}`;
};

/**
 * The picked sessions split over at most `maxCalls` model calls. The pick goes round the
 * projects, so a run of it cut out for one call still holds several.
 */
export const callBatches = <S extends TypedSession>(
  sessions: ReadonlyArray<S>,
  maxCalls = MAX_CALLS,
): ReadonlyArray<ReadonlyArray<S>> => {
  const chars = sessions.reduce((sum, session) => sum + sessionDigest(session).length, 0);
  const count = Math.min(maxCalls, sessions.length, Math.max(1, Math.ceil(chars / CALL_CHARS)));
  const each = Math.ceil(sessions.length / count);
  return Array.from({ length: count }, (_, call) => sessions.slice(call * each, (call + 1) * each));
};

export const youPrompt = (input: {
  readonly known: ReadonlyArray<string>;
  readonly leads: ReadonlyArray<FoundLead>;
  readonly sessions: ReadonlyArray<YouSession>;
}) => {
  const projects = [...new Set(input.sessions.map((session) => session.project))];
  const typed = projects
    .map((project) =>
      [
        `## Project: ${project}`,
        ...input.sessions
          .filter((session) => session.project === project)
          .map((session, index) => `### Session ${index + 1}\n${sessionDigest(session)}`),
      ].join("\n\n"),
    )
    .join("\n\n");
  const known = input.known.map((line) => `- ${line}`).join("\n") || "(nothing yet)";
  const leads =
    input.leads
      .map((lead) => `- [${lead.project}] (${lead.kind}) ${lead.text} -- "${lead.quote}"`)
      .join("\n") || "(none)";
  return `${YOU_PROMPT_SIGNATURE} Do not use tools. Reply with ONE JSON object and nothing else.

Below is what one developer typed to a coding assistant, grouped by the project they typed it in, each message after the end of what the assistant had just said. Find their TRAITS: standing habits of how they work that hold in every project, not in one. Most of what a developer types is the task at hand and teaches nothing: empty lists are the usual, right answer.

A trait has one of three kinds:
- "correction": something they keep correcting the assistant about ("no, don't X", "stop doing Y").
- "preference": how they want work done (how to test, commit, write, report, how much to ask first).
- "decision": how they decide, and what is theirs to decide and must never be decided for them.

Rules:
1. "traits" holds only a habit that shows in TWO OR MORE projects and in ${MEMORY_SIGHTINGS} OR MORE sessions; a line under "Seen earlier" is a session of its own. Give one piece of evidence for each session it shows in, at most two for a project: the project's name exactly as written below, and a quote.
2. A quote is the developer's own words, copied character for character from ONE of their messages, at most ${QUOTE_CHARS} characters. Only lines marked DEVELOPER are theirs: never quote the assistant, and never reword, join or tidy a quote. A habit you cannot quote is not reported.
3. A habit that shows in fewer projects or sessions than that goes in "leads", once for each session that shows it with that session's quote, never in "traits". It is kept, and becomes a trait when enough sessions show it.
4. "Seen earlier" lists such leads from sessions read before. When sessions below show the same habit as some of them, report it in "traits" once there are enough, and give each earlier line's project and quote as a piece of its evidence.
5. Not a trait and not a lead: a one-off instruction for the task at hand ("add a button", "fix the test"), a fact about one codebase, tool or product, and anything under "Already known".
6. "text" is one short standing instruction to an assistant, in the imperative, that makes sense in any project ("Run only the tests next to the change, never the whole suite.").

Already known (do not report these again, in any wording):
${known}

Seen earlier, in too few projects or sessions:
${leads}

What they typed:

${typed}

Reply exactly in this shape:
{"traits": [{"kind": "correction" | "preference" | "decision", "text": "the standing instruction", "evidence": [{"project": "name", "quote": "verbatim"}]}],
"leads": [{"kind": "correction" | "preference" | "decision", "text": "the standing instruction", "project": "name", "quote": "verbatim"}]}`;
};

/** A quote and a message as they are compared: one space between words, one kind of quote mark. */
const comparable = (value: string) =>
  flat(value)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .toLowerCase();

/** What the developer typed, by project, for checking a quote against. */
export interface YouCorpus {
  readonly projects: ReadonlyArray<string>;
  /** The session a quote was typed in, when it was typed in `project`; else none. */
  readonly find: (project: string, quote: string) => YouEvidence | null;
}

export const youCorpus = (
  sessions: ReadonlyArray<YouSession>,
  leads: ReadonlyArray<FoundLead>,
): YouCorpus => {
  const messages = [
    ...sessions.flatMap((session) =>
      session.typed.map(([, typed]) => ({
        project: session.project,
        session: session.stem,
        said: comparable(typed),
      })),
    ),
    // A lead's quote was checked against its session when it was kept.
    ...leads.map((lead) => ({
      project: lead.project,
      session: lead.session,
      said: comparable(lead.quote),
    })),
  ];
  const projects = [...new Set(messages.map((message) => message.project))];
  return {
    projects,
    find: (named, quoted) => {
      const project = projects.find((p) => p.toLowerCase() === strip(named).toLowerCase());
      const quote = head(
        flat(quoted).replace(/^["'\u201c]+|(?:["'\u201d\u2026]|\.{3})+$/g, ""),
        QUOTE_CHARS,
      );
      const wanted = comparable(quote);
      if (project === undefined || wanted.length < MIN_QUOTE_CHARS) return null;
      const from = messages.find((m) => m.project === project && m.said.includes(wanted));
      return from ? { project, quote, session: from.session } : null;
    },
  };
};

export interface FoundTrait {
  readonly kind: YouTraitKind;
  readonly text: string;
  /** Checked quotes from two projects or more, typed in `MEMORY_SIGHTINGS` sessions or more. */
  readonly evidence: ReadonlyArray<YouEvidence>;
}

/** `reflect._object`: the reply's JSON object, or nothing learned. */
const replyObject = (reply: string): Json => {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  return (start < 0 || end <= start ? null : parseJsonObject(reply.slice(start, end + 1))) ?? {};
};

/**
 * What a reply holds once every quote is checked against what the developer typed: the traits
 * two projects and `MEMORY_SIGHTINGS` sessions really show, and the rest as leads, one for each
 * session. A quote nobody typed is dropped, and a trait left short is a lead, whatever list the
 * model put it in.
 */
export const readTraits = (
  reply: string,
  corpus: YouCorpus,
): { readonly traits: ReadonlyArray<FoundTrait>; readonly leads: ReadonlyArray<FoundLead> } => {
  const object = replyObject(reply);
  const traits: FoundTrait[] = [];
  const leads: FoundLead[] = [];
  const consider = (raw: Json, cited: ReadonlyArray<Json>) => {
    const kind = traitKind(raw.kind);
    const said = head(flat(raw.text), TRAIT_CHARS);
    if (!kind || !said) return;
    const evidence: YouEvidence[] = [];
    for (const item of cited) {
      const found = corpus.find(text(item.project), text(item.quote));
      // One quote a session: a second from it shows nothing more.
      if (!found || evidence.some((e) => e.session === found.session)) continue;
      if (evidence.filter((e) => e.project === found.project).length < QUOTES_PER_PROJECT) {
        evidence.push(found);
      }
    }
    const projects = new Set(evidence.map((e) => e.project));
    if (projects.size >= 2 && evidence.length >= MEMORY_SIGHTINGS) {
      traits.push({ kind, text: said, evidence });
      return;
    }
    for (const shown of evidence) leads.push({ kind, text: said, ...shown });
  };
  for (const raw of objects(object.traits)) consider(raw, objects(raw.evidence));
  for (const raw of objects(object.leads)) consider(raw, [raw]);
  return { traits, leads };
};

const says = (said: string, others: ReadonlyArray<string>) =>
  others.some((other) => similar(said, other) >= SAME_CLAIM);

/**
 * `leads` with `found` put first: one line per habit and session, and of one project no more
 * than a trait may cite, the newest kept.
 */
const withLeads = (
  leads: ReadonlyArray<YouLead>,
  found: ReadonlyArray<FoundLead>,
  atMs: number,
): ReadonlyArray<YouLead> => {
  const kept = [...leads];
  for (const lead of found) {
    const alike = (other: YouLead) =>
      other.project === lead.project && similar(other.text, lead.text) >= SAME_CLAIM;
    const same = kept.findIndex((other) => alike(other) && other.session === lead.session);
    if (same >= 0) kept.splice(same, 1);
    kept.unshift({ ...lead, atMs });
    const over = kept.flatMap((other, index) => (alike(other) ? [index] : []));
    for (const index of over.slice(QUOTES_PER_PROJECT).toReversed()) kept.splice(index, 1);
  }
  return kept.slice(0, MAX_LEADS);
};

/** True when `lead`'s quote is one of the quotes `trait` was filed on. */
const isEvidenceOf = (lead: FoundLead, trait: FoundTrait) =>
  trait.evidence.some(
    (cited) =>
      cited.project === lead.project && comparable(lead.quote).includes(comparable(cited.quote)),
  );

interface Candidate {
  readonly file: string;
  readonly folder: string;
  readonly stem: string;
  readonly size: number;
  readonly mtimeMs: number;
}

/** Every main transcript: one per session, at the top of its project's folder. Newest first. */
const transcripts = Effect.fn("TareLearner.youTranscripts")(function* (claudeHome: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(claudeHome, "projects");
  const found: Candidate[] = [];
  for (const folderName of yield* listDirectory(root)) {
    // Subagent transcripts sit in folders below; only a session's own file is at this level.
    for (const name of yield* listDirectory(path.join(root, folderName))) {
      if (!name.endsWith(".jsonl")) continue;
      const file = path.join(root, folderName, name);
      const info = yield* fs.stat(file).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "File") continue;
      found.push({
        file,
        folder: folderName,
        stem: name.slice(0, -".jsonl".length),
        size: Number(info.value.size),
        mtimeMs: Option.match(info.value.mtime, { onNone: () => 0, onSome: (at) => at.getTime() }),
      });
    }
  }
  return found.toSorted((a, b) => b.mtimeMs - a.mtimeMs || (a.file < b.file ? 1 : -1));
});

export interface YouPassInput {
  readonly claudeHome: string;
  readonly ask: YouAsk;
  readonly propose: ProposeTrait;
  readonly known: KnownTraits;
  readonly repositoryOf: RepositoryOf;
}

/**
 * One pass. It reads the newest sessions it has not read yet, a few from each project, so pass
 * after pass works back through the last 90 days until all of it is read. A session is marked
 * read when the model answered for it, so a pass with no model costs nothing and loses nothing.
 */
export const runYouPass = Effect.fn("TareLearner.runYouPass")(function* (input: YouPassInput) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { claudeHome } = input;
  const nowMs = yield* Clock.currentTimeMillis;
  const state = yield* readYouState(claudeHome);
  const all = yield* transcripts(claudeHome);
  const oldestMs = nowMs - WINDOW_MS;
  const seen: Record<string, number> = { ...state.seen };
  const failed: Record<string, number> = { ...state.failed };
  const unplaced: Record<string, number> = { ...state.unplaced };
  const inside = (folder: string, parent: string) =>
    folder === parent || folder.startsWith(`${parent}${path.sep}`);

  const repositories = new Map<string, Option.Option<string>>();
  const pool: YouSession[] = [];
  const pooled = new Map<string, number>();
  const fullFolders = new Set<string>();
  let read = 0;
  for (const file of all) {
    if (pool.length >= POOL_SESSIONS || read >= SCAN_BYTES || file.mtimeMs < oldestMs) break;
    if (nowMs - file.mtimeMs < QUIET_MS) continue;
    if (seen[file.stem] === file.size || fullFolders.has(file.folder)) continue;
    const unplacedMs = unplaced[file.stem];
    if (unplacedMs !== undefined && nowMs - unplacedMs < UNPLACED_RETRY_MS) continue;
    read += Math.min(file.size, MAX_TRANSCRIPT_BYTES);
    const content =
      file.size > MAX_TRANSCRIPT_BYTES
        ? Option.none<string>()
        : yield* fs.readFileString(file.file).pipe(Effect.option);
    const session = Option.isSome(content) ? readTypedSession(content.value) : null;
    // Noise is never read again at this size.
    seen[file.stem] = file.size;
    if (!session || isThrowawayFolder(session.cwd) || inside(session.cwd, claudeHome)) continue;
    const repository = repositories.get(session.cwd) ?? (yield* input.repositoryOf(session.cwd));
    repositories.set(session.cwd, repository);
    if (Option.isNone(repository)) {
      // Its folder may come back, or the app may learn where it belonged.
      delete seen[file.stem];
      unplaced[file.stem] = nowMs;
      continue;
    }
    delete unplaced[file.stem];
    if (isThrowawayFolder(repository.value)) continue;
    delete seen[file.stem];
    const project = path.basename(repository.value) || repository.value;
    const taken = pooled.get(project) ?? 0;
    if (taken + 1 >= POOL_PER_PROJECT) fullFolders.add(file.folder);
    if (taken >= POOL_PER_PROJECT) continue;
    pooled.set(project, taken + 1);
    pool.push({ ...session, ...file, project });
    // A transcript is parsed in one go; the server's other work gets a turn between two.
    yield* Effect.yieldNow;
  }

  const known = [...(yield* input.known)];
  let leads = state.leads
    .map((lead) => (lead.atMs > 0 ? lead : { ...lead, atMs: nowMs }))
    .filter((lead) => nowMs - lead.atMs < LEAD_MS && !says(lead.text, known));
  let sessionsRead = 0;
  let proposed = 0;
  let asked = 0;
  let answered = 0;
  const unanswered: YouSession[] = [];
  const errors: string[] = [];
  for (const batch of callBatches(pickSessions(pool))) {
    asked += 1;
    const reply = yield* input.ask(
      youPrompt({ known: known.slice(0, MAX_KNOWN_SHOWN), leads, sessions: batch }),
    );
    // One call failing says nothing of the next: a timeout, or a reply out of shape.
    if (Option.isNone(reply)) {
      unanswered.push(...batch);
      continue;
    }
    answered += 1;
    sessionsRead += batch.length;
    for (const session of batch) {
      seen[session.stem] = session.size;
      delete failed[session.stem];
    }
    const found = readTraits(reply.value, youCorpus(batch, leads));
    const waiting = [...found.leads];
    for (const trait of found.traits) {
      if (says(trait.text, known)) continue;
      if (proposed >= MAX_PROPOSALS) {
        // Over the cap it is not lost: its quotes bring it back on a later pass.
        for (const cited of trait.evidence) {
          waiting.push({ kind: trait.kind, text: trait.text, ...cited });
        }
        continue;
      }
      const filed = yield* input.propose(trait);
      if (Option.isNone(filed)) {
        errors.push(`could not file "${head(trait.text, 60)}"`);
        continue;
      }
      proposed += 1;
      known.unshift(trait.text);
      // By its quote too: a lead is worded by an earlier reply, and may read nothing like the trait.
      leads = leads.filter(
        (lead) => similar(lead.text, trait.text) < SAME_CLAIM && !isEvidenceOf(lead, trait),
      );
    }
    leads = [
      ...withLeads(
        leads,
        waiting.filter((lead) => !says(lead.text, known)),
        nowMs,
      ),
    ];
  }
  if (asked > 0 && answered === 0) errors.push("the model gave no answer");
  // With no answer at all the model is out, and that is held against no session.
  if (answered > 0) {
    for (const session of unanswered) {
      const failures = (failed[session.stem] ?? 0) + 1;
      if (failures < MAX_FAILURES) {
        failed[session.stem] = failures;
        continue;
      }
      delete failed[session.stem];
      seen[session.stem] = session.size;
    }
  }

  // Nothing is kept for a transcript that is gone or too old to be offered again.
  const live = new Set(all.filter((file) => file.mtimeMs >= oldestMs).map((file) => file.stem));
  const kept = (record: Readonly<Record<string, number>>) =>
    Object.fromEntries(Object.entries(record).filter(([stem]) => live.has(stem)));
  const last: YouLastRun = {
    startedAt: Math.floor(nowMs / 1000),
    sessionsRead,
    proposed,
    error: errors.length ? errors.join("; ") : null,
    // A pass that asked nothing learned nothing about the model.
    answered: asked === 0 ? (state.last?.answered ?? true) : answered > 0,
  };
  yield* writeYouState(claudeHome, {
    seen: kept(seen),
    failed: kept(failed),
    unplaced: kept(unplaced),
    leads,
    last,
  });
  return last;
});
