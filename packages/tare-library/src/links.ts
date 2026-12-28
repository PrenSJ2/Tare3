/**
 * Links between findings. A link is a `[[name]]` in a finding's body, which is all the Python
 * tare reads; the ones tare suggests live in the closing `See also` paragraph, which is never
 * put in front of a prompt. Suggestions are worked out from the findings themselves and written
 * only when the developer keeps one.
 */
import * as Format from "./format.ts";

/** How alike two findings' wording must be to suggest a link, from 0 (nothing shared) to 1. */
export const RELATED = 0.2;
/** Above this they say the same thing: that is a repeat for the lint, not a link. */
const SAME = 0.6;
/** Suggested links waiting at once, so a large brain asks a few at a time. */
export const SUGGESTION_CAP = 5;
const SHARED_LABEL_BONUS = 0.04;
const SHARED_WORDS = 2;
export const SEE_ALSO = /^see also\b/i;
const STOP = new Set(
  (
    "that this with from have been were they them their there then than when what which will " +
    "would should could just into onto over under only also like more most some such very each " +
    "every other another about being does doing done used using make made always never instead " +
    "rather because before after while still again here where"
  ).split(" "),
);

export interface Linkable {
  readonly name: string;
  readonly scope: Format.Scope;
  readonly summary: string;
  readonly body: string;
  readonly tools: ReadonlyArray<string>;
  readonly projects: ReadonlyArray<string>;
  readonly tags: ReadonlyArray<string>;
  readonly links: ReadonlyArray<string>;
  readonly status: string;
  readonly supersededBy: string | null;
}

export interface Suggestion {
  /** Stable for the pair, whichever way round it is found. */
  readonly id: string;
  /** The finding that gains the link. */
  readonly from: string;
  readonly to: string;
  readonly score: number;
}

const pairKey = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

/**
 * 40 hex characters, the same for a pair whichever way round: a journal proposal's id is 32, so
 * the two never meet. It names a card for one decision, so it need not resist forgery.
 */
export const suggestionId = (a: string, b: string) => {
  const text = `link\u0000${pairKey(a, b)}`;
  let id = "";
  for (let seed = 0; seed < 5; seed += 1) {
    let hash = (0x811c9dc5 ^ (seed * 0x9e3779b1)) >>> 0;
    for (let i = 0; i < text.length; i += 1) {
      hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
    }
    id += hash.toString(16).padStart(8, "0");
  }
  return id;
};

const terms = (text: string) =>
  new Set(
    (
      text
        .replace(Format.WIKILINK, " ")
        .toLowerCase()
        .match(/[a-z0-9][a-z0-9_.-]{3,}/g) ?? []
    ).filter((word) => !STOP.has(word)),
  );

const sharedCount = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.filter((value) => b.includes(value)).length;

/** Each finding that names `name`, by name: the other end of every link. */
export function backlinks(findings: ReadonlyArray<Linkable>): ReadonlyMap<string, string[]> {
  const known = new Set(findings.map((finding) => finding.name));
  const into = new Map<string, string[]>();
  for (const finding of findings) {
    for (const link of finding.links) {
      if (link === finding.name || !known.has(link)) continue;
      const held = into.get(link);
      if (held) held.push(finding.name);
      else into.set(link, [finding.name]);
    }
  }
  return into;
}

/**
 * Pairs of live findings that are about the same thing and not yet linked either way, the most
 * alike first. Words count for more the fewer findings use them, so a shared rare term outweighs
 * shared common ones. `refused` holds the pairs the developer turned down (`refusedKey`).
 */
export function suggest(
  findings: ReadonlyArray<Linkable>,
  refused: ReadonlySet<string>,
): Suggestion[] {
  const live = findings.filter(
    (finding) => finding.status !== "archived" && finding.supersededBy === null,
  );
  const words = live.map((finding) =>
    terms(`${finding.name.replaceAll("-", " ")} ${finding.body}`),
  );
  const uses = new Map<string, number>();
  for (const set of words) for (const word of set) uses.set(word, (uses.get(word) ?? 0) + 1);
  const weight = (word: string) => Math.log(1 + live.length / (uses.get(word) ?? 1));
  const mass = words.map((set) => {
    let sum = 0;
    for (const word of set) sum += weight(word);
    return sum;
  });
  const found: Suggestion[] = [];
  for (let i = 0; i < live.length; i += 1) {
    for (let j = i + 1; j < live.length; j += 1) {
      const a = live[i]!;
      const b = live[j]!;
      if (a.links.includes(b.name) || b.links.includes(a.name)) continue;
      if (refused.has(pairKey(a.name, b.name))) continue;
      const [small, large] =
        words[i]!.size <= words[j]!.size ? [words[i]!, words[j]!] : [words[j]!, words[i]!];
      let both = 0;
      let count = 0;
      for (const word of small) {
        if (!large.has(word)) continue;
        both += weight(word);
        count += 1;
      }
      const least = Math.min(mass[i]!, mass[j]!);
      if (count < SHARED_WORDS || least === 0) continue;
      // The share of the shorter finding's wording the other one has, rare words counting most.
      const alike = both / least;
      if (alike >= SAME) continue;
      const score =
        alike +
        SHARED_LABEL_BONUS *
          Math.min(
            3,
            sharedCount(a.tools, b.tools) +
              sharedCount(a.tags, b.tags) +
              sharedCount(a.projects, b.projects),
          );
      if (score < RELATED) continue;
      // The link is written into the one with fewer links, so they spread rather than pile up.
      const [from, to] = a.links.length <= b.links.length ? [a, b] : [b, a];
      found.push({ id: suggestionId(a.name, b.name), from: from.name, to: to.name, score });
    }
  }
  return found.toSorted((x, y) => y.score - x.score || x.id.localeCompare(y.id));
}

export const refusedKey = pairKey;

/** The file split at the end of its frontmatter, the body's own paragraphs apart. */
const open = (text: string) => {
  const end = text.startsWith("---\n") ? text.indexOf("\n---\n", 3) : -1;
  if (end < 0) return null;
  const body = text.slice(end + 5);
  const lead = /^\s*/.exec(body)?.[0] ?? "";
  return { head: text.slice(0, end + 5) + lead, parts: body.trim().split(/\n{2,}/) };
};

const linksIn = (text: string) => Array.from(text.matchAll(Format.WIKILINK), (m) => m[1] ?? "");

/** The finding's file text with `[[name]]` added to its closing `See also` paragraph. */
export function withLink(text: string, name: string): string {
  const file = open(text);
  if (!file || linksIn(file.parts.join("\n\n")).includes(name)) return text;
  const last = file.parts.at(-1) ?? "";
  if (SEE_ALSO.test(last)) file.parts[file.parts.length - 1] = `${last},\n[[${name}]]`;
  else file.parts.push(`See also [[${name}]]`);
  return `${file.head}${file.parts.join("\n\n")}\n`;
}

/**
 * The file text with `[[name]]` taken out of its `See also` paragraphs, and a paragraph left
 * with no link dropped. A link the author wrote into a sentence is theirs to edit, and is kept.
 */
export function withoutLink(text: string, name: string): string {
  const file = open(text);
  if (!file) return text;
  let changed = false;
  const parts = file.parts.flatMap((paragraph) => {
    const links = linksIn(paragraph);
    if (!SEE_ALSO.test(paragraph) || !links.includes(name)) return [paragraph];
    changed = true;
    const kept = links.filter((link) => link !== name);
    return kept.length === 0 ? [] : [`See also ${kept.map((link) => `[[${link}]]`).join(",\n")}`];
  });
  return changed ? `${file.head}${parts.join("\n\n")}\n` : text;
}
