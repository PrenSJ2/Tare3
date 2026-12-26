/**
 * The Python tare's file formats, rule for rule (each function names the Python it mirrors).
 * Its quirks are kept on purpose, such as `status_note: ` with a trailing space: a file written
 * here must read back the same in Python, and the reverse.
 */
// oxlint-disable effecttsgo/global-date -- Python's `date.today()` is the local calendar day; these are plain calendar conversions to match it.

export const SCOPES = ["universal", "tool", "project"] as const;
export type Scope = (typeof SCOPES)[number];

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;
/** `brain.WIKILINK`: a `[[name]]` link to another entry. */
export const WIKILINK = /\[\[([a-z0-9-]+)\]\]/g;
const BLOCK_ITEMS = String.raw`(?:\n[ \t]*-[ \t]+[^\n]*)+`;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * What Python counts as whitespace (`str.isspace`, and `\s` in `re`), for use inside a character
 * class. JavaScript's `\s` adds U+FEFF and lacks U+001C to U+001F and U+0085, so text holding
 * one of those would collapse, and hash, differently here than in the Python.
 */
export const PY_SPACE = String.raw`\t-\r\x1c-\x20\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;
const SPACES = new RegExp(`[${PY_SPACE}]+`);
const EDGE_SPACES = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, "g");

/** Python's `" ".join(text.split())`. */
export const collapse = (text: string) => text.split(SPACES).filter(Boolean).join(" ");

/** Python's `str.strip()`. */
export const strip = (text: string) => text.replace(EDGE_SPACES, "");

/** Python's `str.strip(chars)`. */
const stripChars = (text: string, chars: string) => {
  let start = 0;
  let end = text.length;
  while (start < end && chars.includes(text[start]!)) start++;
  while (end > start && chars.includes(text[end - 1]!)) end--;
  return text.slice(start, end);
};

export interface Frontmatter {
  readonly front: string;
  readonly body: string;
}

export function splitFrontmatter(text: string): Frontmatter | null {
  const match = FRONTMATTER.exec(text);
  return match ? { front: match[1] ?? "", body: (match[2] ?? "").trim() } : null;
}

/** `brain._scalar`: `\s*` deliberately runs past an empty value, as the Python's does. */
function brainScalar(front: string, key: string): string {
  const match = new RegExp(`^${key}:\\s*(.*)$`, "m").exec(front);
  return match ? (match[1] ?? "").trim() : "";
}

function brainList(front: string, key: string): string[] {
  const raw = brainScalar(front, key);
  if (!raw || raw === "[]" || raw === "null" || raw === "~") return [];
  return stripChars(raw, "[]")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** `prefs._scalar`: `[ \t]*`, so an empty value stays empty. */
export function prefsScalar(front: string, key: string): string {
  const match = new RegExp(`^${escapeRegExp(key)}:[ \\t]*(.*)$`, "m").exec(front);
  return match ? (match[1] ?? "").trim() : "";
}

const unquote = (value: string) => {
  let out = value.trim();
  if (out.length >= 2 && out[0] === out.at(-1) && (out[0] === '"' || out[0] === "'")) {
    out = out.slice(1, -1).trim();
  }
  return out;
};

/** `prefs._list`: `[a, b]`, quoted items, or a YAML block list. */
function prefsList(front: string, key: string): string[] {
  const raw = prefsScalar(front, key);
  let items: string[];
  if (!raw) {
    const block = new RegExp(`^${escapeRegExp(key)}:[ \\t]*(${BLOCK_ITEMS})`, "m").exec(front);
    if (!block) return [];
    items = (block[1] ?? "")
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => line.trim().slice(1));
  } else if (raw === "[]" || raw === "null" || raw === "~") {
    return [];
  } else {
    items = stripChars(raw, "[]").split(",");
  }
  return items.map(unquote).filter(Boolean);
}

const firstParagraphSummary = (body: string) =>
  (body.split("\n\n")[0] ?? "").replace(/\s+/g, " ").trim();

const knownScope = (raw: string): Scope =>
  (SCOPES as ReadonlyArray<string>).includes(raw) ? (raw as Scope) : "project";

const nullish = (raw: string) => (raw === "" || raw === "null" || raw === "~" ? null : raw);

export interface Finding {
  readonly kind: "finding";
  readonly name: string;
  readonly scope: Scope;
  readonly body: string;
  readonly summary: string;
  readonly confidence: string;
  readonly tools: string[];
  readonly projects: string[];
  readonly tags: string[];
  readonly supersededBy: string | null;
  readonly links: string[];
  readonly status: string;
  readonly statusNote: string;
  readonly lastConfirmed: string;
  readonly reviewBy: string;
  readonly learned: string;
  readonly source: string;
  readonly accepted: string;
  readonly commit: string;
}

/** `brain.parse`. `stem` is the file name without `.md`. */
export function parseFinding(stem: string, text: string): Finding | null {
  const split = splitFrontmatter(text);
  if (!split) return null;
  const { front, body } = split;
  return {
    kind: "finding",
    name: brainScalar(front, "name") || stem,
    scope: knownScope(brainScalar(front, "scope") || "project"),
    body,
    summary: firstParagraphSummary(body),
    confidence: brainScalar(front, "confidence") || "verified",
    tools: brainList(front, "tools"),
    projects: brainList(front, "projects"),
    tags: brainList(front, "tags"),
    supersededBy: nullish(brainScalar(front, "superseded_by")),
    links: [...new Set(Array.from(body.matchAll(WIKILINK), (m) => m[1] ?? ""))].toSorted(),
    status: brainScalar(front, "status") || "active",
    // brain.py's `\s*` reads the next line for the empty `status_note: ` that confirming writes.
    statusNote: prefsScalar(front, "status_note"),
    lastConfirmed: prefsScalar(front, "last_confirmed"),
    reviewBy: prefsScalar(front, "review_by"),
    // Not read by brain.py; shown, and lifecycle.review_date ignores it for findings.
    learned: prefsScalar(front, "learned"),
    source: prefsScalar(front, "source"),
    accepted: prefsScalar(front, "accepted"),
    commit: prefsScalar(front, "commit"),
  };
}

export interface Preference {
  readonly kind: "preference";
  readonly name: string;
  readonly scope: Scope;
  readonly body: string;
  readonly summary: string;
  readonly appliesWhen: string[];
  readonly tools: string[];
  readonly projects: string[];
  readonly learned: string;
  readonly source: string;
  readonly supersededBy: string | null;
  readonly status: string;
  readonly statusNote: string;
  readonly lastConfirmed: string;
  readonly reviewBy: string;
  readonly commit: string;
  /** Tare3's own keys, which `prefs.parse` passes over: a trait's kind and the day it was kept. */
  readonly trait: TraitKind | null;
  readonly accepted: string;
}

export const TRAIT_KINDS = ["correction", "preference", "decision"] as const;
export type TraitKind = (typeof TRAIT_KINDS)[number];

const TRAIT_TAG = "trait:";

export const traitTag = (kind: TraitKind) => `${TRAIT_TAG}${kind}`;

const knownTrait = (raw: string): TraitKind | null =>
  TRAIT_KINDS.find((kind) => kind === raw) ?? null;

/** The trait a proposal's journal `tags` mark it as, if any. */
export const traitOfTags = (tags: ReadonlyArray<string>): TraitKind | null => {
  for (const tag of tags) {
    const kind = tag.startsWith(TRAIT_TAG) ? knownTrait(tag.slice(TRAIT_TAG.length)) : null;
    if (kind) return kind;
  }
  return null;
};

export const withoutTraitTags = (tags: ReadonlyArray<string>) =>
  tags.filter((tag) => !tag.startsWith(TRAIT_TAG));

/** `prefs.parse`. */
export function parsePreference(stem: string, text: string): Preference | null {
  const split = splitFrontmatter(text);
  if (!split) return null;
  const { front, body } = split;
  return {
    kind: "preference",
    name: prefsScalar(front, "name") || stem,
    scope: knownScope(prefsScalar(front, "scope") || "project"),
    body,
    summary: firstParagraphSummary(body),
    appliesWhen: prefsList(front, "applies_when"),
    tools: prefsList(front, "tools"),
    projects: prefsList(front, "projects"),
    learned: prefsScalar(front, "learned"),
    source: prefsScalar(front, "source"),
    supersededBy: nullish(prefsScalar(front, "superseded_by")),
    status: prefsScalar(front, "status") || "active",
    statusNote: prefsScalar(front, "status_note"),
    lastConfirmed: prefsScalar(front, "last_confirmed"),
    reviewBy: prefsScalar(front, "review_by"),
    commit: prefsScalar(front, "commit"),
    trait: knownTrait(prefsScalar(front, "trait")),
    accepted: prefsScalar(front, "accepted"),
  };
}

/** A finding's `> Evidence: ...` line: the words it was proposed from. */
export function evidenceInBody(body: string): string | null {
  const match = /^> Evidence:[ \t]*(.+)$/m.exec(body);
  return match ? (match[1] ?? "").trim() : null;
}

/** How long an entry holds before it is due to be looked at again. */
const REVIEW_DAYS: Record<string, number> = { project: 90, tool: 180, universal: 365 };

export interface Day {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

export const formatDay = (day: Day) => `${pad(day.year, 4)}-${pad(day.month)}-${pad(day.day)}`;

/** Python's `date.fromisoformat` for the plain `YYYY-MM-DD` form tare writes. */
function parseDay(raw: string): Day | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;
  const day = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const probe = new Date(Date.UTC(day.year, day.month - 1, day.day));
  return probe.getUTCFullYear() === day.year &&
    probe.getUTCMonth() === day.month - 1 &&
    probe.getUTCDate() === day.day &&
    day.year >= 1
    ? day
    : null;
}

const addDays = (day: Day, days: number): Day => {
  const at = new Date(Date.UTC(day.year, day.month - 1, day.day + days));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() };
};

/** Python's `date.today()`: the local calendar day. */
export const localDay = (epochMs: number): Day => {
  const at = new Date(epochMs);
  return { year: at.getFullYear(), month: at.getMonth() + 1, day: at.getDate() };
};

export const reviewAfter = (scope: string, start: Day) =>
  formatDay(addDays(start, REVIEW_DAYS[scope] ?? 90));

/**
 * `lifecycle.review_date`: `review_by`, else from `last_confirmed` or `learned` (a preference's;
 * a finding has none in the Python), else the file's modification day.
 */
export function reviewDate(
  item: {
    readonly kind: "finding" | "preference";
    readonly scope: string;
    readonly reviewBy: string;
    readonly lastConfirmed: string;
    readonly learned: string;
  },
  fileDay: Day,
): string {
  const explicit = parseDay(item.reviewBy);
  if (explicit) return formatDay(explicit);
  let start: Day | null = null;
  const candidates = [item.lastConfirmed, item.kind === "preference" ? item.learned : ""];
  for (const raw of candidates) {
    const text = String(raw ?? "").slice(0, 10);
    start = parseDay(text.length === 7 ? `${text}-01` : text);
    if (start) break;
  }
  return reviewAfter(item.scope, start ?? fileDay);
}

/** `lifecycle._set`: set one frontmatter key, adding it before the closing `---` if absent. */
export function setFrontmatterKey(text: string, key: string, value: string): string {
  const flat = collapse(value);
  const pattern = new RegExp(`^${escapeRegExp(key)}:.*$`, "m");
  const end = text.indexOf("\n---", 3);
  let head = end === -1 ? text : text.slice(0, end);
  const rest = end === -1 ? "" : text.slice(end);
  if (pattern.test(head)) {
    head = head.replace(pattern, () => `${key}: ${flat}`);
  } else {
    head = `${head.replace(/\n+$/, "")}\n${key}: ${flat}`;
  }
  return head + rest;
}

/** `proposals._set_superseded`, including its insert when the line is already that value. */
export function setSuperseded(text: string, by: string): string {
  const updated = text.replace(/^superseded_by:.*$/m, () => `superseded_by: ${by}`);
  if (updated !== text) return updated;
  return text.replace("\n---\n", () => `\nsuperseded_by: ${by}\n---\n`);
}

const NAME_CAP = 60;
export const MIN_TERM_CHARS = 3;

/** `prefs._slug`: the first sentence, lower-cased, cut at a word past 60 characters. */
export function preferenceSlug(text: string): string {
  const first = text.trim().split(/(?<=[.!?])\s|\n/)[0] ?? "";
  let slug = first
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length > NAME_CAP) {
    const cut = slug.slice(0, NAME_CAP + 1);
    const at = cut.lastIndexOf("-");
    slug = (at === -1 ? cut : cut.slice(0, at)).replace(/^-+|-+$/g, "");
  }
  return slug;
}

/** `proposals._slug`: a finding's file name. */
export const findingSlug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");

/** `prefs._clean_terms`: one line each, no list syntax, no repeats (any case). */
export function cleanTerms(values: ReadonlyArray<string>): string[] {
  const out: string[] = [];
  for (const value of values) {
    const term = String(value)
      .replace(/[[\],]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (term && !out.some((t) => t.toLowerCase() === term.toLowerCase())) out.push(term);
  }
  return out;
}

/** `prefs._pattern(term) is not None`: some word has a letter or digit to match on. */
export const termCanMatch = (term: string) =>
  term
    .trim()
    .toLowerCase()
    .split(/[\s_-]+/)
    .some((word) => /[a-z0-9]/.test(word));

export function renderPreferenceFile(input: {
  readonly name: string;
  readonly scope: string;
  readonly appliesWhen: ReadonlyArray<string>;
  readonly tools: ReadonlyArray<string>;
  readonly projects: ReadonlyArray<string>;
  readonly learned: string;
  readonly source: string;
  readonly body: string;
}): string {
  const front = [
    `name: ${input.name}`,
    "type: preference",
    `scope: ${input.scope}`,
    `applies_when: [${input.appliesWhen.join(", ")}]`,
    `tools: [${input.tools.join(", ")}]`,
    `projects: [${input.projects.join(", ")}]`,
    `learned: ${input.learned}`,
    `source: ${input.source}`.trimEnd(),
    "superseded_by: null",
  ].join("\n");
  return `---\n${front}\n---\n\n${input.body.trim()}\n`;
}

/** The `applies_when` line replaced in place, as `prefs.remember` does for a repeated choice. */
export function replaceAppliesWhen(original: string, terms: ReadonlyArray<string>): string {
  const line = `applies_when: [${terms.join(", ")}]`;
  const pattern = new RegExp(`^applies_when:[^\\n]*(?:${BLOCK_ITEMS})?`, "m");
  if (pattern.test(original)) return original.replace(pattern, () => line);
  return original.replace("\n---\n", () => `\n${line}\n---\n`);
}

export function renderFindingFile(input: {
  readonly name: string;
  readonly scope: string;
  readonly tools: ReadonlyArray<string>;
  readonly projects: ReadonlyArray<string>;
  readonly tags: ReadonlyArray<string>;
  readonly source: string;
  readonly accepted: string;
  readonly reviewBy: string;
  readonly evidenceSha: string;
  readonly commit: string;
  readonly text: string;
  readonly why: string;
  readonly how: string;
  readonly excerpt: string;
}): string {
  const body = [input.text, ""];
  if (input.why) body.push(`**Why it matters:** ${input.why}`, "");
  if (input.how) body.push(`**How to apply:** ${input.how}`, "");
  if (input.excerpt) body.push(`> Evidence: ${input.excerpt}`, "");
  const front = [
    `name: ${input.name}`,
    "type: finding",
    `scope: ${input.scope}`,
    `tools: [${input.tools.join(", ")}]`,
    `projects: [${input.projects.join(", ")}]`,
    "confidence: observed",
    `source: session ${input.source}`.trimEnd(),
    "superseded_by: null",
    `tags: [${input.tags.join(", ")}]`,
    `accepted: ${input.accepted}`,
    `review_by: ${input.reviewBy}`,
    ...(input.evidenceSha ? [`evidence_sha: ${input.evidenceSha}`] : []),
    ...(input.commit ? [`commit: ${input.commit}`] : []),
  ].join("\n");
  return `---\n${front}\n---\n\n${body.join("\n").trim()}\n`;
}

/** A number Python wrote as a float: `1797845400.0` keeps its `.0`. */
export class PyFloat {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}

/** `json.dumps(value, ensure_ascii=False)`: `", "` and `": "` separators, keys in given order. */
export function pythonJson(value: unknown): string {
  if (value instanceof PyFloat) {
    const text = JSON.stringify(value.value);
    return Number.isInteger(value.value) && !text.includes("e") ? `${text}.0` : text;
  }
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}: ${pythonJson(v)}`).join(", ")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const sortKeysDeep = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .toSorted()
        .map((key) => [key, sortKeysDeep((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
};

/** `json.dumps(data, indent=1, sort_keys=True)`, ASCII-escaped as Python's default is. */
export function pythonJsonIndented(value: unknown): string {
  return JSON.stringify(sortKeysDeep(value), null, 1).replace(
    /[\u0080-￿]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** `datetime.now(timezone.utc).strftime("%Y-%m")`: a preference's `learned`. */
export const utcMonth = (epochMs: number) => new Date(epochMs).toISOString().slice(0, 7);

/** `datetime.now(timezone.utc).isoformat(timespec="seconds")`. */
export const utcIsoSeconds = (epochMs: number) =>
  `${new Date(epochMs).toISOString().slice(0, 19)}+00:00`;

/** A JSON object, or null for anything else or for text that is not JSON. */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
