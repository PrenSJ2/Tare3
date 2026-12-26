/**
 * The You pass: what the developer does in every project, learned from what they typed across
 * all of them. One model call reads sessions from several projects and names traits; a trait is
 * proposed only when words the developer typed in two projects show it. Tare3's own: the Python
 * tare has no such pass, so it keeps its own state (`swarm/you.json`) and is no part of `runOnce`.
 */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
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
const MAX_KNOWN_SHOWN = 80;
/** A pass stops looking once it has this many sessions to choose from, or has read this much. */
const POOL_SESSIONS = 48;
const SCAN_BYTES = 256 * 1024 * 1024;
const MAX_TRANSCRIPT_BYTES = 32 * 1024 * 1024;
/** More of one project than a pass could pick is left for the next, so the pool spans projects. */
const POOL_PER_PROJECT = 6;

const KINDS: ReadonlyArray<YouTraitKind> = ["correction", "preference", "decision"];

/** A habit one project has shown so far, kept until a second one shows it. */
export interface YouLead {
  readonly kind: YouTraitKind;
  readonly text: string;
  readonly project: string;
  readonly quote: string;
  readonly session: string;
}

export interface YouLastRun {
  /** Unix seconds. */
  readonly startedAt: number;
  readonly sessionsRead: number;
  readonly proposed: number;
  readonly error: string | null;
  /** False when a model was asked and gave no answer at all. */
  readonly answered: boolean;
}

export interface YouState {
  /** Sessions last written before this are never read; null until a first pass got an answer. */
  readonly sinceMs: number | null;
  /** The size each session was read at, or was found to hold nothing. */
  readonly seen: Readonly<Record<string, number>>;
  readonly leads: ReadonlyArray<YouLead>;
  readonly last: YouLastRun | null;
}

const EMPTY_STATE: YouState = { sinceMs: null, seen: {}, leads: [], last: null };

const traitKind = (value: unknown) => KINDS.find((kind) => kind === text(value).toLowerCase());

const readLead = (raw: Json): YouLead | null => {
  const kind = traitKind(raw.kind);
  const lead = {
    text: text(raw.text),
    project: text(raw.project),
    quote: text(raw.quote),
    session: text(raw.session),
  };
  return kind && lead.text && lead.project && lead.quote ? { kind, ...lead } : null;
};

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
    sinceMs: typeof raw.sinceMs === "number" ? raw.sinceMs : null,
    seen: Object.fromEntries(
      Object.entries(isObject(raw.seen) ? raw.seen : {}).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number",
      ),
    ),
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
  readonly leads: ReadonlyArray<YouLead>;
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
1. "traits" holds only a habit that shows in TWO OR MORE projects. Give one piece of evidence for each project it shows in: the project's name exactly as written below, and a quote.
2. A quote is the developer's own words, copied character for character from ONE of their messages, at most ${QUOTE_CHARS} characters. Only lines marked DEVELOPER are theirs: never quote the assistant, and never reword, join or tidy a quote. A habit you cannot quote is not reported.
3. A habit that shows in ONE project only goes in "leads" with its one quote, never in "traits". It is kept, and becomes a trait when another project shows it.
4. "Seen earlier" lists such leads from sessions read before. When a project below shows the same habit as one of them, report it in "traits" and give the earlier line's project and quote as one piece of its evidence.
5. Not a trait and not a lead: a one-off instruction for the task at hand ("add a button", "fix the test"), a fact about one codebase, tool or product, and anything under "Already known".
6. "text" is one short standing instruction to an assistant, in the imperative, that makes sense in any project ("Run only the tests next to the change, never the whole suite.").

Already known (do not report these again, in any wording):
${known}

Seen earlier, in one project only:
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
  leads: ReadonlyArray<YouLead>,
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
  /** Checked quotes from two projects or more. */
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
 * two projects or more really show, and the rest as leads. A quote nobody typed is dropped, and
 * a trait left with one project is a lead, whatever list the model put it in.
 */
export const readTraits = (
  reply: string,
  corpus: YouCorpus,
): { readonly traits: ReadonlyArray<FoundTrait>; readonly leads: ReadonlyArray<YouLead> } => {
  const object = replyObject(reply);
  const traits: FoundTrait[] = [];
  const leads: YouLead[] = [];
  const consider = (raw: Json, cited: ReadonlyArray<Json>) => {
    const kind = traitKind(raw.kind);
    const said = head(flat(raw.text), TRAIT_CHARS);
    if (!kind || !said) return;
    const evidence: YouEvidence[] = [];
    for (const item of cited) {
      const found = corpus.find(text(item.project), text(item.quote));
      if (!found || evidence.some((e) => e.project === found.project && e.quote === found.quote)) {
        continue;
      }
      if (evidence.filter((e) => e.project === found.project).length < QUOTES_PER_PROJECT) {
        evidence.push(found);
      }
    }
    const projects = new Set(evidence.map((e) => e.project));
    if (projects.size >= 2) traits.push({ kind, text: said, evidence });
    else if (evidence[0]) leads.push({ kind, text: said, ...evidence[0] });
  };
  for (const raw of objects(object.traits)) consider(raw, objects(raw.evidence));
  for (const raw of objects(object.leads)) consider(raw, [raw]);
  return { traits, leads };
};

const says = (said: string, others: ReadonlyArray<string>) =>
  others.some((other) => similar(said, other) >= SAME_CLAIM);

/** `leads` with `found` put first: one line per habit and project, the newest kept. */
const withLeads = (
  leads: ReadonlyArray<YouLead>,
  found: ReadonlyArray<YouLead>,
): ReadonlyArray<YouLead> => {
  const kept = [...leads];
  for (const lead of found) {
    const same = kept.findIndex(
      (other) => other.project === lead.project && similar(other.text, lead.text) >= SAME_CLAIM,
    );
    if (same >= 0) kept.splice(same, 1);
    kept.unshift(lead);
  }
  return kept.slice(0, MAX_LEADS);
};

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
 * One pass. The first reads the newest sessions of as many projects as it can and leaves the
 * rest of the past unread; later ones read what went quiet since. A session is marked read only
 * when the model answered for it, so a pass with no model costs nothing and loses nothing.
 */
export const runYouPass = Effect.fn("TareLearner.runYouPass")(function* (input: YouPassInput) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { claudeHome } = input;
  const nowMs = yield* Clock.currentTimeMillis;
  const state = yield* readYouState(claudeHome);
  const all = yield* transcripts(claudeHome);
  const seen: Record<string, number> = {};
  const inside = (folder: string, parent: string) =>
    folder === parent || folder.startsWith(`${parent}${path.sep}`);

  const repositories = new Map<string, string>();
  const pool: YouSession[] = [];
  const pooled = new Map<string, number>();
  const fullFolders = new Set<string>();
  let read = 0;
  for (const file of all) {
    if (pool.length >= POOL_SESSIONS || read >= SCAN_BYTES) break;
    if (nowMs - file.mtimeMs < QUIET_MS) continue;
    if (state.sinceMs !== null && file.mtimeMs < state.sinceMs) break;
    if (state.seen[file.stem] === file.size || fullFolders.has(file.folder)) continue;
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
    if (isThrowawayFolder(repository)) continue;
    delete seen[file.stem];
    const project = path.basename(repository) || repository;
    const taken = pooled.get(project) ?? 0;
    if (taken + 1 >= POOL_PER_PROJECT) fullFolders.add(file.folder);
    if (taken >= POOL_PER_PROJECT) continue;
    pooled.set(project, taken + 1);
    pool.push({ ...session, ...file, project });
    // A transcript is parsed in one go; the server's other work gets a turn between two.
    yield* Effect.yieldNow;
  }

  const known = [...(yield* input.known)];
  let leads = state.leads.filter((lead) => !says(lead.text, known));
  let sessionsRead = 0;
  let proposed = 0;
  let asked = 0;
  let answered = 0;
  const errors: string[] = [];
  for (const batch of callBatches(pickSessions(pool))) {
    asked += 1;
    const reply = yield* input.ask(
      youPrompt({ known: known.slice(0, MAX_KNOWN_SHOWN), leads, sessions: batch }),
    );
    // No answer means the model is out: these sessions, and the ones after, wait for the next pass.
    if (Option.isNone(reply)) break;
    answered += 1;
    sessionsRead += batch.length;
    for (const session of batch) seen[session.stem] = session.size;
    const found = readTraits(reply.value, youCorpus(batch, leads));
    const waiting = [...found.leads];
    for (const trait of found.traits) {
      if (says(trait.text, known)) continue;
      const first = trait.evidence[0];
      if (proposed >= MAX_PROPOSALS) {
        // Over the cap it is not lost: its first quote brings it back on a later pass.
        if (first) waiting.push({ kind: trait.kind, text: trait.text, ...first });
        continue;
      }
      const filed = yield* input.propose(trait);
      if (Option.isNone(filed)) {
        errors.push(`could not file "${head(trait.text, 60)}"`);
        continue;
      }
      proposed += 1;
      known.unshift(trait.text);
      leads = leads.filter((lead) => similar(lead.text, trait.text) < SAME_CLAIM);
    }
    leads = [
      ...withLeads(
        leads,
        waiting.filter((lead) => !says(lead.text, known)),
      ),
    ];
  }
  if (asked > 0 && answered === 0) errors.push("the model gave no answer");

  // Sizes are kept only for files a later pass could still be offered.
  const sinceMs = state.sinceMs ?? (asked > 0 && answered === 0 ? null : nowMs - QUIET_MS);
  const live = new Set(
    all.filter((file) => sinceMs === null || file.mtimeMs >= sinceMs).map((file) => file.stem),
  );
  const last: YouLastRun = {
    startedAt: Math.floor(nowMs / 1000),
    sessionsRead,
    proposed,
    error: errors.length ? errors.join("; ") : null,
    answered: asked === 0 || answered > 0,
  };
  yield* writeYouState(claudeHome, {
    sinceMs,
    seen: Object.fromEntries(
      Object.entries({ ...state.seen, ...seen }).filter(([stem]) => live.has(stem)),
    ),
    leads,
    last,
  });
  return last;
});
