/**
 * One check across every place a rule about how to work can live (the Python's `memlint.py`):
 * Claude Code's auto memory for each repository, CLAUDE.md files, and tare's findings and
 * preferences. It reports rules repeated across projects, rules said twice in one place, and
 * pairs where one says not to. A list to read, never a verdict: nothing here changes a file.
 */
import type { TareMemoryLintGroup, TareMemoryLintReport } from "@t3tools/contracts/tare/memory";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as Format from "./format.ts";
import type { Finding, Preference } from "./format.ts";
import type { Loaded } from "./memoryCache.ts";
import { cut } from "./receipts.ts";

const REPEAT = 0.6;
export const MIN_WORDS = 6;
const MAX_CONFLICTS = 25;
const TOPIC_SHARED = 3;
const TOPIC_SHARE = 0.25;

const STOP = new Set(
  (
    "the and for that this with from have has had are was were not but you your they them " +
    "their there then than when what which who will would should could can just into onto " +
    "over under only also like more most some such very each every other another about " +
    "been being does did doing done use used using make made get got its it's don't do " +
    "always never instead rather because before after while still again here where how"
  ).split(" "),
);

// Python's `\b` and `\W` are Unicode-aware; these spell the same boundaries out.
const NEGATION =
  /(?:(?<![\p{L}\p{N}_])(?:never|don'?t|do not|must not|should not|avoid)(?![\p{L}\p{N}_])|^[^\p{L}\p{N}_]*(?:stop|no)(?![\p{L}\p{N}_]))/iu;
const BOILERPLATE = /^This file provides guidance to Claude Code/i;
const FRONT = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;
const S = `[${Format.PY_SPACE}]`;
const HEAD_END = new RegExp(String.raw`(?<=[.!?])${S}|${S}\*\*|${S}>${S}`);
const BULLET = new RegExp(String.raw`^${S}*(?:[-*+]|\p{Nd}+\.)${S}+`, "u");
const DESCRIPTION = new RegExp(String.raw`(?:^|\n)description:${S}*([^\n]+)`);
const TYPE = new RegExp(String.raw`(?:^|\n)${S}*type:${S}*([\p{L}\p{N}_]+)`, "u");
const LEARNED_BY_TARE = new RegExp(String.raw`(?:^|\n)${S}*learned-by:${S}*tare`);
const LINE_BREAK = /\r\n|[\n\r\v\f\u001c-\u001e\u0085\u2028\u2029]/;

export interface LintEntry {
  readonly store: "auto-memory" | "auto-memory (tare)" | "claude-md" | "finding" | "preference";
  /** `""` for a global entry. */
  readonly project: string;
  /** A path, or `path#line` for one line of a CLAUDE.md. */
  readonly ref: string;
  readonly text: string;
  readonly universal: boolean;
  /** Auto memory's own type; only `rule`, `feedback` and `user` are ways of working. */
  readonly kind: string;
}

export interface LintReport {
  /** The same rule in two or more projects and nowhere universal: candidates to promote. */
  readonly repeats: ReadonlyArray<ReadonlyArray<LintEntry>>;
  readonly twice: ReadonlyArray<ReadonlyArray<LintEntry>>;
  readonly conflicts: ReadonlyArray<readonly [LintEntry, LintEntry]>;
}

/** Python's `str.splitlines()`. */
export const splitLines = (text: string) => {
  const lines = text.split(LINE_BREAK);
  if (lines.at(-1) === "") lines.pop();
  return lines;
};

/** `proposals._words`. */
export const words = (text: string) =>
  new Set(text.toLowerCase().match(/[a-z0-9][a-z0-9_./~-]{2,}/g) ?? []);

/** `outcomes._content`: the words that carry a subject. */
const content = (text: string) =>
  new Set((text.toLowerCase().match(/[a-z0-9][a-z0-9_.-]{3,}/g) ?? []).filter((w) => !STOP.has(w)));

const shared = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
  let count = 0;
  for (const word of a) if (b.has(word)) count += 1;
  return count;
};

/** `proposals._similar`: the share of the shorter text's words the other one has. */
export const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === 0 || b.size === 0 ? 0 : shared(a, b) / Math.min(a.size, b.size);

/** `outcomes.about_same`: about the same subject, which is less than saying the same. */
const aboutSame = (a: string, b: string) => {
  const wa = content(a);
  const wb = content(b);
  if (wa.size === 0 || wb.size === 0) return false;
  const both = shared(wa, wb);
  return both >= TOPIC_SHARED && both / Math.min(wa.size, wb.size) >= TOPIC_SHARE;
};

/** The rule itself: its first sentence. Bodies say "never" in passing; the headline points. */
const head = (text: string) => {
  const end = text.search(HEAD_END);
  return cut(end === -1 ? text : text.slice(0, end), 240);
};

/** Whether the rule forbids: two rules of opposite polarity are never the same rule. */
export const negated = (text: string) => NEGATION.test(head(text));

const isRule = (entry: LintEntry) => ["rule", "feedback", "user"].includes(entry.kind);
const documentOf = (entry: LintEntry) => entry.ref.split("#", 1)[0] ?? "";

/** Two rules can only conflict if both would be followed at once. Findings are facts. */
const together = (a: LintEntry, b: LintEntry) =>
  isRule(a) &&
  isRule(b) &&
  a.store !== "finding" &&
  b.store !== "finding" &&
  (a.universal || b.universal || !a.project || !b.project || a.project === b.project);

const projectsOf = (group: ReadonlyArray<LintEntry>) =>
  new Set(group.map((entry) => entry.project).filter(Boolean));

// Every pair of entries is compared, so a few thousand rules is millions of pairs. The loop hands
// the event loop back after this many, a few milliseconds' work, so the server keeps answering.
const PAIRS_PER_SLICE = 20_000;

/** `memlint.lint`. Entries with fewer than six words are left out: overlap there is chance. */
export const lint = Effect.fn("TareMemory.lintEntries")(function* (all: ReadonlyArray<LintEntry>) {
  const entries = all
    .map((entry) => ({ entry, words: words(entry.text) }))
    .filter(({ words: w }) => w.size >= MIN_WORDS)
    .map(({ entry, words: w }) => ({
      entry,
      words: w,
      document: documentOf(entry),
      negated: negated(entry.text),
    }));
  const parent = entries.map((_, index) => index);
  const find = (start: number) => {
    let i = start;
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const conflicts: Array<{ score: number; pair: readonly [LintEntry, LintEntry] }> = [];
  let compared = 0;
  for (const [i, a] of entries.entries()) {
    compared += entries.length - i - 1;
    if (compared >= PAIRS_PER_SLICE) {
      compared = 0;
      yield* Effect.yieldNow;
    }
    for (let j = i + 1; j < entries.length; j++) {
      const b = entries[j]!;
      // One file's lines are its author's own context.
      if (a.document === b.document) continue;
      const score = overlap(a.words, b.words);
      // Opposite polarity wins over overlap: "use spaces" and "never use spaces" share every word.
      if (a.negated !== b.negated) {
        if (
          together(a.entry, b.entry) &&
          (score >= REPEAT || aboutSame(head(a.entry.text), head(b.entry.text)))
        ) {
          conflicts.push({ score, pair: [a.entry, b.entry] });
        }
      } else if (score >= REPEAT) {
        parent[find(i)] = find(j);
      }
    }
  }
  const groups = new Map<number, LintEntry[]>();
  entries.forEach(({ entry }, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(entry);
    else groups.set(root, [entry]);
  });
  const repeats: LintEntry[][] = [];
  const twice: LintEntry[][] = [];
  for (const group of groups.values()) {
    const projects = projectsOf(group);
    if (projects.size >= 2 && group.every(isRule) && !group.some((entry) => entry.universal)) {
      repeats.push(group);
    } else if (group.length >= 2 && projects.size <= 1) {
      twice.push(group);
    }
  }
  return {
    repeats: repeats.toSorted((a, b) => projectsOf(b).size - projectsOf(a).size),
    twice,
    conflicts: conflicts
      .toSorted((a, b) => b.score - a.score)
      .slice(0, MAX_CONFLICTS)
      .map(({ pair }) => pair),
  } satisfies LintReport;
});

/**
 * What `memlint.propose_promotions` files for one repeated rule. The Python takes the three
 * longest shared words in set order, so equal lengths vary run to run; here they go by word.
 */
export function promotion(group: ReadonlyArray<LintEntry>) {
  const first = group[0]?.text ?? "";
  const sets = group.map((entry) => content(entry.text));
  const common = [...(sets[0] ?? [])].filter((word) => sets.every((set) => set.has(word)));
  const candidates = common.length > 0 ? common : [...content(first)];
  return {
    text: first,
    when: candidates
      .toSorted((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))
      .slice(0, 3),
    excerpt: group
      .slice(0, 3)
      .map((entry) => `${entry.project}: ${cut(entry.text, 120)}`)
      .join(" | "),
    why: `the same rule is saved separately in ${[...projectsOf(group)].toSorted().join(", ")}`,
  };
}

/** How a repeat is named when the developer asks for it to be proposed. */
const groupKey = (group: ReadonlyArray<LintEntry>) => group[0]?.ref ?? "";

/** The repeats named by `keys`, as a report `proposePromotions` can file. */
export const repeatsNamed = (report: LintReport, keys: ReadonlyArray<string>): LintReport => ({
  repeats: report.repeats.filter((group) => keys.includes(groupKey(group))),
  twice: [],
  conflicts: [],
});

const VIEW_GROUPS = 40;
const VIEW_TEXT = 240;

/** The report as a client is sent it: texts cut short and each list capped. */
export function reportView(report: LintReport): TareMemoryLintReport {
  const view = (groups: ReadonlyArray<ReadonlyArray<LintEntry>>): TareMemoryLintGroup[] =>
    groups.slice(0, VIEW_GROUPS).map((group) => ({
      key: groupKey(group),
      entries: group.map(({ store, project, ref, text }) => ({
        store,
        project,
        ref,
        text: cut(text, VIEW_TEXT),
      })),
    }));
  return {
    repeats: view(report.repeats),
    repeatCount: report.repeats.length,
    twice: view(report.twice),
    twiceCount: report.twice.length,
    conflicts: view(report.conflicts),
    conflictCount: report.conflicts.length,
  };
}

export const make = Effect.fn("TareMemlint.make")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const isDirectory = (dir: string) =>
    fs.stat(dir).pipe(
      Effect.map((info) => info.type === "Directory"),
      Effect.orElseSucceed(() => false),
    );

  /**
   * `memory.resolve_project`: a transcript folder's key back to the folder it names. The key
   * replaces `/` with `-` and real names contain hyphens, so candidates are walked on disk,
   * longest component first, and every part must be used: a moved project resolves to nothing.
   */
  const resolveProject = Effect.fn("TareMemlint.resolveProject")(function* (key: string) {
    const walk: (base: string, remaining: ReadonlyArray<string>) => Effect.Effect<string | null> =
      Effect.fnUntraced(function* (base, remaining) {
        if (remaining.length === 0) return base;
        for (let take = remaining.length; take > 0; take--) {
          const next = path.join(base, remaining.slice(0, take).join("-"));
          if (!(yield* isDirectory(next))) continue;
          const found = yield* walk(next, remaining.slice(take));
          if (found !== null) return found;
        }
        return null;
      });
    const parts = key.replace(/^-+/, "").split("-").filter(Boolean);
    return parts.length === 0 ? null : yield* walk("/", parts);
  });

  const list = (dir: string) =>
    fs.readDirectory(dir).pipe(
      Effect.map((names) => names.toSorted()),
      Effect.orElseSucceed(() => [] as string[]),
    );

  const autoMemory = Effect.fn("TareMemlint.autoMemory")(function* (projectsDir: string) {
    const entries: LintEntry[] = [];
    const roots = new Map<string, string>();
    for (const key of yield* list(projectsDir)) {
      const folder = path.join(projectsDir, key, "memory");
      if (!(yield* isDirectory(folder))) continue;
      const root = yield* resolveProject(key);
      const project = root === null ? (key.split("-").at(-1) ?? "") : path.basename(root);
      if (root !== null) roots.set(project, root);
      for (const name of yield* list(folder)) {
        if (!name.endsWith(".md") || name === "MEMORY.md") continue;
        const file = path.join(folder, name);
        const raw = yield* fs.readFileString(file).pipe(Effect.option);
        if (Option.isNone(raw)) continue;
        const found = FRONT.exec(raw.value);
        const front = found?.[1] ?? "";
        const body = found ? (found[2] ?? "") : raw.value;
        const description = DESCRIPTION.exec(front)?.[1] ?? "";
        const kind = TYPE.exec(front)?.[1];
        const first = Format.strip(body).split("\n\n").find(Format.strip) ?? "";
        const text = Format.collapse(`${description} ${first}`);
        if (!text) continue;
        entries.push({
          store: LEARNED_BY_TARE.test(front) ? "auto-memory (tare)" : "auto-memory",
          project,
          ref: file,
          text,
          universal: false,
          kind: kind?.toLowerCase() ?? "rule",
        });
      }
    }
    return { entries, roots };
  });

  const claudeMd = Effect.fn("TareMemlint.claudeMd")(function* (file: string, project: string) {
    const raw = yield* fs.readFileString(file).pipe(Effect.option);
    if (Option.isNone(raw)) return [];
    return splitLines(raw.value).flatMap((line, index): LintEntry[] => {
      const text = Format.strip(line.replace(BULLET, ""));
      const keep =
        Format.collapse(text).split(" ").length >= MIN_WORDS &&
        !["#", "```", "|", "@"].some((mark) => text.startsWith(mark)) &&
        !BOILERPLATE.test(text);
      return keep
        ? [
            {
              store: "claude-md",
              project,
              ref: `${file}#${index + 1}`,
              text,
              universal: !project,
              kind: "rule",
            },
          ]
        : [];
    });
  });

  /** `memlint.collect`: every entry, from every store, that is live. */
  const collect = Effect.fn("TareMemlint.collect")(function* (brain: {
    readonly findings: ReadonlyArray<Loaded<Finding>>;
    readonly preferences: ReadonlyArray<Loaded<Preference>>;
  }) {
    const { entries, roots } = yield* autoMemory(path.join(home, "projects"));
    entries.push(...(yield* claudeMd(path.join(home, "CLAUDE.md"), "")));
    for (const [project, root] of [...roots].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      entries.push(...(yield* claudeMd(path.join(root, "CLAUDE.md"), project)));
    }
    for (const { item, path: ref } of brain.findings) {
      if (item.supersededBy || item.status === "archived") continue;
      entries.push({
        store: "finding",
        project: item.projects.join(","),
        ref,
        text: item.summary,
        universal: item.scope !== "project",
        kind: "rule",
      });
    }
    for (const { item, path: ref } of brain.preferences) {
      if (item.supersededBy || item.status === "archived") continue;
      entries.push({
        store: "preference",
        project: item.projects.join(","),
        ref,
        text: item.summary,
        universal: item.scope !== "project",
        kind: "rule",
      });
    }
    return entries;
  });

  return { collect };
});
