/**
 * Which saved knowledge a prompt is told, and how it reads (`tare.prefs`). Matching is literal on
 * purpose: every entry names the words in the prompt that decided it, and no match adds nothing.
 * A wrong search result costs a glance; a wrong injection is read as an instruction.
 */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as Format from "./format.ts";
import type * as MemoryCache from "./memoryCache.ts";
import { isTarePrompt } from "./promptSignatures.ts";
import * as TareLibrary from "./TareLibrary.ts";
import * as TareMemory from "./TareMemory.ts";

/** A prompt that already holds this carries the block: a session the orchestrator started. */
export const MARKER = "tare: standing knowledge that applies to this prompt";

/**
 * How the supervisor's carry-on message opens (`asInstruction` in `@t3tools/tare-supervisor`).
 * It speaks for the developer about work already under way, so nothing is matched against it.
 */
export const CARRY_ON_OPENING = "[autonomy -- speaking for the developer while they are away]";

/** The tool a session contests an entry with, named in the block's last line. */
const PROPOSE_TOOL = "tare_propose_memory";

const TEXT_CAP = 600;
const MAX_FINDINGS = 2;
const PROMPT_LOG_CHARS = 200;
const DEFAULT_LIMIT = 5;

const SPACE = new RegExp(`[${Format.PY_SPACE}]`);
const WORD_BREAKS = new RegExp(`[${Format.PY_SPACE}_-]+`);
const EDGE_PUNCTUATION = /^[.,;:!?()[\]{}<>"'`]+|[.,;:!?()[\]{}<>"'`]+$/g;
const ALPHANUMERIC = /^[\p{L}\p{N}]$/u;
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9+#._-]*$/;

/** Python counts characters, not UTF-16 units. */
const size = (text: string) => [...text].length;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/**
 * `prefs._pattern`: whole words, any case, simple plurals. "website" matches "Websites" and not
 * "websiteless"; "landing page" matches "landing-page" and "landingpage". Nothing looser.
 */
function pattern(term: string): RegExp | null {
  const words = Format.strip(term).toLowerCase().split(WORD_BREAKS).filter(Boolean);
  if (!words.some((word) => /[a-z0-9]/.test(word))) return null;
  const joined = words.map(escapeRegExp).join(`[${Format.PY_SPACE}_-]*`);
  // No plural on a very short word: "go" + "es" is "goes", a different word.
  const plural = size(words.at(-1) ?? "") >= Format.MIN_TERM_CHARS ? "(?:e?s)?" : "";
  return new RegExp(`(?<![a-z0-9])${joined}${plural}(?![a-z0-9])`, "giu");
}

const isAlphanumeric = (text: string, index: number) => {
  const point = text.codePointAt(index);
  return point !== undefined && ALPHANUMERIC.test(String.fromCodePoint(point));
};

/**
 * `prefs._not_prose`: whether a match sits inside a path, a URL or an identifier, where the word
 * says nothing about what is being asked. "a website/app" is prose, so one slash decides nothing.
 */
function notProse(prompt: string, start: number, end: number): boolean {
  let left = start;
  while (left > 0 && !SPACE.test(prompt[left - 1] ?? "")) left -= 1;
  let right = end;
  while (right < prompt.length && !SPACE.test(prompt[right] ?? "")) right += 1;
  const chunk = prompt.slice(left, right).replace(EDGE_PUNCTUATION, "");
  if (chunk.includes("\\") || chunk.includes("://") || /^(?:\/|~\/|\.\/|\.\.\/)/.test(chunk)) {
    return true;
  }
  if (chunk.includes("/") && (chunk.split("/").length > 2 || /\.[A-Za-z0-9]/.test(chunk))) {
    return true;
  }
  const before = prompt[start - 1] ?? "";
  const after = prompt[end] ?? "";
  if (before === "_" || after === "_") return true;
  if (after === "." && isAlphanumeric(prompt, end + 1)) return true;
  return before === "." && start >= 2 && isAlphanumeric(prompt, start - 2);
}

/** `prefs._hits`: the terms the prompt contains as words, longest first. */
export function hits(terms: ReadonlyArray<string>, prompt: string): string[] {
  return terms
    .filter((term) => {
      const matcher = pattern(term);
      if (matcher === null) return false;
      for (const match of prompt.matchAll(matcher)) {
        if (!notProse(prompt, match.index, match.index + match[0].length)) return true;
      }
      return false;
    })
    .toSorted((a, b) => size(b) - size(a) || (a < b ? -1 : a > b ? 1 : 0));
}

const quoted = (terms: ReadonlyArray<string>) =>
  terms
    .slice(0, 3)
    .map((term) => `"${term}"`)
    .join(", ");

/** `prefs._injectable`: the body, short enough to put in front of every matching prompt. */
function injectable(body: string): string {
  const kept: string[] = [];
  let used = 0;
  for (const paragraph of body.split("\n\n")) {
    const flat = Format.collapse(paragraph);
    // Wikilinks are navigation for a person browsing the files.
    if (!flat || flat.toLowerCase().startsWith("see also")) continue;
    if (kept.length > 0 && used + size(flat) > TEXT_CAP) break;
    kept.push(flat);
    used += size(flat);
  }
  const text = kept.join("\n");
  if (size(text) <= TEXT_CAP) return text;
  const cut = [...text].slice(0, TEXT_CAP).join("");
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace === -1 ? cut : cut.slice(0, lastSpace)).replace(/[ ,;:]+$/, "")} ...`;
}

/** `prefs._marked`: a contested or possibly stale entry is still shown, the doubt first. */
function marked(item: { readonly status: string; readonly statusNote: string }, text: string) {
  if (item.status !== "contested") return text;
  const why = item.statusNote ? `: ${item.statusNote}` : "";
  return `(CONTESTED${why} -- check before relying on it)\n${text}`;
}

/**
 * `prefs._trustworthy_tools`: a finding's tools, or nothing when the list is visibly damaged. One
 * entry that is not a name means the line is not a tool list, so none of it is matched.
 */
const trustworthyTools = (tools: ReadonlyArray<string>) =>
  tools.some((tool) => !PLAIN_NAME.test(tool))
    ? []
    : tools.filter((tool) => size(tool) >= Format.MIN_TERM_CHARS);

export interface Applied {
  readonly name: string;
  readonly kind: "preference" | "finding";
  readonly text: string;
  /** The words in the prompt that decided it. */
  readonly reason: string;
  readonly path: string;
}

export interface Entries {
  readonly findings: ReadonlyArray<MemoryCache.Loaded<Format.Finding>>;
  readonly preferences: ReadonlyArray<MemoryCache.Loaded<Format.Preference>>;
}

interface Ranked {
  /** Ordering only, never a gate: due for review last, then the most and the longest matches. */
  readonly key: ReadonlyArray<number>;
  readonly name: string;
  readonly applied: Applied;
}

/** Python's tuple ordering; its sort is stable, and so is this one. */
const byKey = (a: Ranked, b: Ranked) => {
  for (const [index, left] of a.key.entries()) {
    const right = b.key[index] ?? left;
    if (left !== right) return left - right;
  }
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};

/**
 * `prefs.applicable`: preferences first (matched on a term somebody chose), then at most two
 * findings scoped to a tool or to this project, matched on a tool the prompt names. A superseded
 * or archived entry is never returned, and neither is a universal finding: its tools say where it
 * was learned, not where it applies.
 */
export const applicable = Effect.fn("TareInjection.applicable")(function* (input: {
  readonly prompt: string;
  /** The names this place goes by; none excludes everything saved for one project. */
  readonly projects: ReadonlyArray<string>;
  readonly entries: Entries;
  /** The local day, `YYYY-MM-DD`: an entry due for review sorts behind those that are not. */
  readonly today: string;
  readonly limit?: number;
  /** The doubt for an entry saved for this project whose files moved; asked only on a match. */
  readonly staleNote: (entry: {
    readonly name: string;
    readonly body: string;
    readonly links: ReadonlyArray<string>;
    readonly bodies?: ReadonlyMap<string, string>;
  }) => Effect.Effect<string>;
}) {
  const { prompt, entries } = input;
  const limit = input.limit ?? DEFAULT_LIMIT;
  if (Format.strip(prompt) === "" || limit <= 0) return [];

  const here = (projects: ReadonlyArray<string>) => {
    const saved = new Set(projects.map((project) => project.toLowerCase()));
    return input.projects.find((name) => name !== "" && saved.has(name.toLowerCase())) ?? null;
  };
  const due = (loaded: MemoryCache.Loaded<Format.Finding | Format.Preference>) =>
    loaded.item.status !== "archived" &&
    Format.reviewDate(loaded.item, Format.localDay(loaded.mtimeMs)) <= input.today;
  const text = Effect.fn("TareInjection.text")(function* (
    item: Format.Finding | Format.Preference,
    links: ReadonlyArray<string>,
    bodies?: ReadonlyMap<string, string>,
  ) {
    const stale =
      item.scope === "project"
        ? yield* input.staleNote({
            name: item.name,
            body: item.body,
            links,
            ...(bodies === undefined ? {} : { bodies }),
          })
        : "";
    return marked(item, stale ? `${stale}\n${injectable(item.body)}` : injectable(item.body));
  });

  const preferences: Ranked[] = [];
  for (const loaded of entries.preferences) {
    const { item } = loaded;
    if (item.supersededBy || item.status === "archived") continue;
    const project = item.scope === "project" ? here(item.projects) : null;
    if (item.scope === "project" && project === null) continue;
    const terms = hits(item.appliesWhen, prompt);
    const named = item.scope === "tool" ? hits(item.tools, prompt) : [];
    if (terms.length === 0 && named.length === 0) continue;
    const reason = [
      ...(terms.length > 0 ? [`the prompt mentions ${quoted(terms)}`] : []),
      ...(named.length > 0 ? [`the prompt names the tool ${quoted(named)}`] : []),
    ].join(" and ");
    preferences.push({
      key: [
        Number(due(loaded)),
        -(terms.length + named.length),
        -Math.max(...[...terms, ...named].map(size)),
      ],
      name: item.name,
      applied: {
        name: item.name,
        kind: "preference",
        text: yield* text(
          item,
          Array.from(item.body.matchAll(Format.WIKILINK), (match) => match[1] ?? ""),
        ),
        reason: project === null ? reason : `${reason}, in project ${project}`,
        path: loaded.path,
      },
    });
  }
  const out = preferences
    .toSorted(byKey)
    .slice(0, limit)
    .map((ranked) => ranked.applied);

  const room = Math.min(MAX_FINDINGS, limit - out.length);
  if (room <= 0) return out;
  const bodies = new Map(
    entries.findings
      .filter((loaded) => loaded.item.scope === "project")
      .map((loaded) => [loaded.item.name, loaded.item.body]),
  );
  const findings: Ranked[] = [];
  for (const loaded of entries.findings) {
    const { item } = loaded;
    if (item.supersededBy || item.status === "archived" || item.scope === "universal") continue;
    if (item.scope === "project" && here(item.projects) === null) continue;
    const named = hits(trustworthyTools(item.tools), prompt);
    if (named.length === 0) continue;
    findings.push({
      key: [Number(due(loaded)), -named.length],
      name: item.name,
      applied: {
        name: item.name,
        kind: "finding",
        text: yield* text(item, item.links, bodies),
        reason: `the prompt names the tool ${quoted(named)}`,
        path: loaded.path,
      },
    });
  }
  return [
    ...out,
    ...findings
      .toSorted(byKey)
      .slice(0, room)
      .map((ranked) => ranked.applied),
  ];
});

/** Python's `splitlines` on text whose only breaks are `\n`: no row for an empty end. */
const lines = (text: string) =>
  text === "" ? [] : (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");

/** `prefs.render`: the block a session is given; `""` for nothing. */
export function render(applied: ReadonlyArray<Applied>): string {
  if (applied.length === 0) return "";
  return [
    `${MARKER} (saved earlier with \`tare remember\`; if the prompt itself says otherwise, the prompt wins):`,
    ...applied.flatMap((item) => [
      "",
      `- ${item.kind} \`${item.name}\` -- applies because ${item.reason}`,
      ...lines(item.text).map((row) => `  ${row}`),
    ]),
    "",
    `If one of these turns out to be wrong here, say so: call \`${PROPOSE_TOOL}\` with kind \`contest\`, the entry's name and what you saw.`,
  ].join("\n");
}

/**
 * The hook's skip rules: a prompt that already carries the block, one of tare's own questions to
 * a model, and the supervisor carrying a conversation on.
 */
export const skipsInjection = (prompt: string) =>
  Format.strip(prompt) === "" ||
  prompt.includes(MARKER) ||
  isTarePrompt(prompt) ||
  prompt.trimStart().startsWith(CARRY_ON_OPENING);

/** `prefs.log_injection`'s line: the record of what a prompt was told, and why later. */
export const injectionLogLine = (entry: {
  readonly atMs: number;
  readonly sessionId: string;
  readonly project: string;
  readonly prompt: string;
  readonly names: ReadonlyArray<string>;
}) =>
  `${Format.pythonJson({
    at: Format.utcIsoSeconds(entry.atMs),
    session_id: entry.sessionId,
    project: entry.project,
    prompt: [...entry.prompt].slice(0, PROMPT_LOG_CHARS).join(""),
    names: entry.names,
  })}\n`;

/**
 * `attention.line`: what memory is waiting on, for a session to pass on; `""` when nothing is,
 * which is the usual case. The Python names its own commands; here the developer has the Library.
 */
export function attentionLine(counts: {
  readonly proposals: number;
  readonly stale: number;
  readonly due: number;
}): string {
  const unrecorded = [
    ...(counts.stale > 0 ? [`${counts.stale} saved fact(s) for this repo may be out of date`] : []),
    ...(counts.due > 0 ? [`${counts.due} due for review`] : []),
  ];
  const parts = [
    ...(counts.proposals > 0
      ? [`${counts.proposals} memory proposal(s) wait for the developer`]
      : []),
    ...(unrecorded.length > 0 ? [unrecorded.join("; ")] : []),
  ];
  return parts.length === 0
    ? ""
    : `tare memory: ${parts.join(" · ")} (the developer settles these in the Library, under Memory)`;
}

interface Place {
  readonly root: string | null;
  readonly names: ReadonlyArray<string>;
}

/** How many folders' repositories are remembered before the oldest is asked for again. */
const PLACES_KEPT = 256;

/**
 * The prompt hook as one call (`prefs.prompt_hook`): what to put ahead of `prompt`, logged. No
 * model, no database, and no brain file is read while none has changed.
 */
export const make = Effect.fn("TareInjection.make")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const store = yield* TareLibrary.TareLibraryStore;
  const memory = yield* TareMemory.TareMemory;
  const logPath = path.join(store.tareDir, "injections.jsonl");
  const places = new Map<string, Place>();

  /**
   * The names a folder's project is saved under: its main repository's, so a worktree shares its
   * repository's memory, then the folder's own, which is all the Python tries.
   */
  const place = Effect.fn("TareInjection.place")(function* (cwd: string) {
    const held = places.get(cwd);
    if (held !== undefined) return held;
    const root = yield* memory.repoRoot(cwd);
    const found: Place = {
      root,
      names: [
        ...new Set([
          ...(root === null ? [] : [yield* memory.projectName(root)]),
          path.basename(cwd),
        ]),
      ],
    };
    // A folder that is not a repository yet is asked again: it may become one.
    if (root !== null) {
      if (places.size >= PLACES_KEPT) places.delete(places.keys().next().value ?? cwd);
      places.set(cwd, found);
    }
    return found;
  });

  const forPrompt = Effect.fn("TareInjection.forPrompt")(function* (input: {
    readonly prompt: string;
    readonly cwd: string | null;
    readonly sessionId: string;
  }) {
    if (skipsInjection(input.prompt)) return null;
    const entries = yield* memory.entries;
    // git is only worth asking when something was saved for one project.
    const scoped = [...entries.preferences, ...entries.findings].some(
      ({ item }) => item.scope === "project" && item.status !== "archived" && !item.supersededBy,
    );
    const where: Place =
      input.cwd === null
        ? { root: null, names: [] }
        : scoped
          ? yield* place(input.cwd)
          : { root: null, names: [path.basename(input.cwd)] };
    const applied = yield* applicable({
      prompt: input.prompt,
      projects: where.names,
      entries,
      today: Format.formatDay(yield* store.today),
      staleNote: (entry) => memory.staleNote({ ...entry, root: where.root }),
    });
    if (applied.length === 0) return null;
    const names = applied.map((item) => item.name);
    // The log is the record of the injection, not a condition of it.
    yield* fs.makeDirectory(store.tareDir, { recursive: true }).pipe(
      Effect.andThen(Clock.currentTimeMillis),
      Effect.flatMap((atMs) =>
        fs.writeFileString(
          logPath,
          injectionLogLine({
            atMs,
            sessionId: input.sessionId,
            project: where.names[0] ?? "",
            prompt: input.prompt,
            names,
          }),
          { flag: "a" },
        ),
      ),
      Effect.ignore,
    );
    return { block: render(applied), names };
  });

  return { forPrompt };
});
