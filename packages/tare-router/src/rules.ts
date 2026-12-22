/**
 * `swarm.router`'s rules: what in a prompt names a project, what asks for a new one, and what a
 * target the developer named means. Pure: the projects are Tare3's own list, and what is on disk
 * comes in as `RouterWorld`.
 */
import { collapse, utcIsoSeconds } from "@t3tools/tare-library/format";
import { pythonRegex, pythonRepr, translatePattern } from "@t3tools/tare-supervisor/python";

export const MAX_CANDIDATES = 5;

/** A project the router can send a prompt to. */
export interface KnownProject {
  readonly name: string;
  readonly path: string;
  readonly live_sessions: number;
  /** UTC, to the second, or null when nothing has run in it. */
  readonly last_active: string | null;
  /** What its newest conversations were about; only the model reads these. */
  readonly titles?: ReadonlyArray<string>;
}

export interface Candidate {
  readonly name: string;
  readonly path: string;
  readonly why: string;
}

/** What the rules need to know of the machine, read before they run. */
export interface RouterWorld {
  /** The folder new projects are proposed in. */
  readonly projectsRoot: string;
  /** What is in that folder already. */
  readonly rootEntries: ReadonlyArray<string>;
  /** That folder holds every project, so work for no one project can be sent to it. */
  readonly holdsProjects: boolean;
  readonly home: string;
  /** Whether one word is something a prompt would say without meaning a project. */
  readonly ordinary: (word: string) => boolean;
}

/** Directory names that are also ordinary words in a prompt about code (`_GENERIC`). */
export const GENERIC: ReadonlySet<string> = new Set([
  "app",
  "api",
  "web",
  "website",
  "site",
  "code",
  "test",
  "tests",
  "docs",
  "src",
  "main",
  "example",
  "examples",
  "agent",
  "env",
  "new",
  "project",
  "server",
  "client",
  "demo",
  "tmp",
  "temp",
]);

const NEW_NOUNS =
  "project|repo|repository|app|application|site|website|webapp|web app|tool|cli|library|package|plugin|extension|bot|game";
const STARTS_NEW = pythonRegex(
  String.raw`\b(start|create|make|build|scaffold|bootstrap|set\s?up|spin\s+up|init|initiali[sz]e)\b(\s+(me|us))?(\s+(a|an|the|my|our))?\s+(brand[- ]new|new)\s+(\w+\s+){0,3}?(${NEW_NOUNS})\b`,
  { ignoreCase: true },
);
const QUOTES = "\"'`";
const CALLED = pythonRegex(
  String.raw`\b(?:called|named)\s+(?:[${QUOTES}]([^${QUOTES}\n]{1,60})[${QUOTES}]|([A-Za-z0-9][\w.-]*(?:[ \t]+[\w.-]+){0,3}))`,
  { ignoreCase: true },
);
const NAME_ENDS = new RegExp(
  translatePattern(
    String.raw`\s+(?:that|which|who|for|to|with|and|but|so|then|using|in|on|at|from|where|it|i|we)\b.*$`,
    { dotAll: true },
  ),
  "ui",
);
const POSSESSIVE = pythonRegex(String.raw`['\u2019]s\b`, { global: true });

/** Words a new project's name is never made of (`_SLUG_STOP`). */
export const SLUG_STOP: ReadonlySet<string> = new Set(
  (
    "a an the my our me us for to of in on with and that which new brand please can you i want " +
    "need would like it is be start create make build scaffold bootstrap set up setup spin init " +
    "initialise initialize called named from scratch some this let lets s"
  ).split(" "),
);

const split = (text: string) => collapse(text).split(" ").filter(Boolean);

export const tokens = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);

const compact = (text: string) => tokens(text).join("");

const baseName = (path: string) => path.split(/[\\/]/).findLast((part) => part !== "") ?? path;

/** Each word with whether it opens and closes the run of characters it was typed in. */
function placedTokens(text: string) {
  return split(text).flatMap((run) => {
    const words = tokens(run.replace(POSSESSIVE, ""));
    return words.map((word, index) => ({
      word,
      opens: index === 0,
      closes: index === words.length - 1,
    }));
  });
}

/**
 * `router._ordinary` over a word list (`/usr/share/dict/words`), with the commonest endings taken
 * off. With no list the answer is yes: not being able to tell is not a reason to decide.
 */
export function ordinaryIn(wordList: string | null): (word: string) => boolean {
  if (wordList === null) return () => true;
  const listed = new Set(wordList.toLowerCase().split("\n"));
  return (raw) => {
    const word = raw.toLowerCase();
    const forms = [word];
    for (const ending of ["s", "es", "ed", "ing"]) {
      if (word.endsWith(ending) && word.length - ending.length >= 3) {
        forms.push(word.slice(0, -ending.length));
      }
    }
    return forms.some((form) => listed.has(form));
  };
}

/** Whether a name can decide a route on its own: a compound, or one no prompt says by accident. */
export function distinctive(name: string, world: Pick<RouterWorld, "ordinary">): boolean {
  const parts = tokens(name);
  const [only] = parts;
  if (parts.length !== 1 || only === undefined) return parts.length > 0;
  return /\d/.test(only) || !world.ordinary(only);
}

/**
 * `router._named`: the known projects whose names are in the prompt, in the order they appear. A
 * name matches as whole words with its separators free, and must stand on its own.
 */
export function named<P extends KnownProject>(prompt: string, known: ReadonlyArray<P>): P[] {
  const placed = placedTokens(prompt);
  const hits: Array<{ start: number; end: number; project: P }> = [];
  for (const project of known) {
    const wanted = compact(project.name);
    if (wanted.length < 3 || GENERIC.has(wanted)) continue;
    search: for (let start = 0; start < placed.length; start++) {
      if (!placed[start]!.opens) continue;
      let joined = "";
      for (let end = start; end < Math.min(start + 5, placed.length); end++) {
        joined += placed[end]!.word;
        if (joined === wanted) {
          if (placed[end]!.closes) {
            hits.push({ start, end, project });
            break search;
          }
          break;
        }
        if (!wanted.startsWith(joined)) break;
      }
    }
  }
  return hits
    .filter(
      (hit) =>
        !hits.some(
          (other) =>
            other.start <= hit.start &&
            hit.end <= other.end &&
            (other.start !== hit.start || other.end !== hit.end),
        ),
    )
    .toSorted((a, b) => a.start - b.start)
    .map((hit) => hit.project);
}

export const startsNew = (prompt: string) => STARTS_NEW.test(prompt);

export function slugify(text: string, limit = 4): string {
  return tokens(text)
    .filter((word) => !SLUG_STOP.has(word))
    .slice(0, limit)
    .join("-")
    .slice(0, 48)
    .replace(/^-+|-+$/g, "");
}

/** A directory name for a project the prompt asks to start. */
export function newName(prompt: string): string {
  const called = CALLED.exec(prompt);
  if (called) {
    const given = slugify(called[1] || (called[2] ?? "").replace(NAME_ENDS, ""));
    if (given) return given;
  }
  return slugify(prompt) || "new-project";
}

const joinPath = (root: string, name: string) => `${root.replace(/[\\/]+$/, "")}/${name}`;

/**
 * `router._proposed`: the first of `<root>/<name>`, `<name>-2`, ... that is neither on disk nor a
 * project that exists. Proposed, never created.
 */
export function proposed(
  name: string,
  known: ReadonlyArray<KnownProject>,
  world: Pick<RouterWorld, "projectsRoot" | "rootEntries">,
): { readonly name: string; readonly path: string } {
  const taken = new Set(known.map((project) => project.name.toLowerCase()));
  const onDisk = new Set(world.rootEntries);
  let candidate = name;
  for (let n = 2; onDisk.has(candidate) || taken.has(candidate.toLowerCase()); n++) {
    candidate = `${name}-${n}`;
  }
  return { name: candidate, path: joinPath(world.projectsRoot, candidate) };
}

export const candidate = (project: KnownProject, why: string): Candidate => ({
  name: project.name,
  path: project.path,
  why,
});

export function standing(project: KnownProject): string {
  if (project.live_sessions) {
    return `${project.live_sessions} live session${project.live_sessions === 1 ? "" : "s"}`;
  }
  return project.last_active ? `last active ${project.last_active.slice(0, 10)}` : "known project";
}

/** `first` (already explained), then the most recently active others. */
export function candidates(
  first: ReadonlyArray<Candidate>,
  known: ReadonlyArray<KnownProject>,
): Candidate[] {
  const out = [...first];
  const have = new Set(out.map((item) => item.path));
  for (const project of known) {
    if (out.length >= MAX_CANDIDATES) break;
    if (have.has(project.path)) continue;
    out.push(candidate(project, standing(project)));
    have.add(project.path);
  }
  return out.slice(0, MAX_CANDIDATES);
}

/** Projects a name that matched nothing might have been meant for. */
export function near<P extends KnownProject>(target: string, known: ReadonlyArray<P>): P[] {
  const wanted = compact(target);
  return known.filter((project) => wanted !== "" && compact(project.name).includes(wanted));
}

/** A path as typed, with `~` opened and `.`, `..` and doubled slashes taken out. */
function wholePath(typed: string, home: string): string {
  const opened = typed === "~" || typed.startsWith("~/") ? home + typed.slice(1) : typed;
  const parts: string[] = [];
  for (const part of opened.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/**
 * `router._resolve_target`: the projects a target the developer named means, and how it was
 * found (or, with none, why it was turned away; "" when it simply is not a name). Unlike the
 * Python, a path that is in no project here is turned away: Tare3 starts work in its own
 * projects only.
 */
export function resolveTarget<P extends KnownProject>(
  target: string,
  known: ReadonlyArray<P>,
  world: Pick<RouterWorld, "home">,
): { readonly hits: ReadonlyArray<P>; readonly how: string } {
  const wanted = target.trim();
  if (!wanted) return { hits: [], how: "" };
  const exact = known.filter((project) => project.name.toLowerCase() === wanted.toLowerCase());
  if (exact.length > 0) return { hits: exact, how: "you named it" };
  if (wanted.includes("/") || wanted.startsWith("~") || wanted.startsWith(".")) {
    if (!wanted.startsWith("/") && !wanted.startsWith("~")) {
      return {
        hits: [],
        how: `${pythonRepr(wanted)} is a relative path; name the project or give the whole path`,
      };
    }
    const path = wholePath(wanted, world.home);
    const at = known.find((project) => project.path === path);
    if (at) return { hits: [at], how: "you named its path" };
    const [inside] = known
      .filter((project) => path.startsWith(`${project.path.replace(/\/+$/, "")}/`))
      .toSorted((a, b) => b.path.length - a.path.length);
    return inside
      ? { hits: [inside], how: `you named a path inside ${inside.name}` }
      : { hits: [], how: `${path} is not in a project here` };
  }
  const wantedCompact = compact(wanted);
  const byFolder = known.filter((project) => compact(baseName(project.path)) === wantedCompact);
  return byFolder.length > 0 ? { hits: byFolder, how: "you named it" } : { hits: [], how: "" };
}

/**
 * The projects as the router names them (`router._known`'s naming): most recently active first,
 * each by its folder's name, with the parent folder when the name is shared or an ordinary word.
 */
export function knownProjects(
  rows: ReadonlyArray<{
    readonly path: string;
    readonly liveSessions: number;
    /** Seconds since the epoch it was last active, 0 when never. */
    readonly lastActive: number;
    readonly titles?: ReadonlyArray<string>;
  }>,
): KnownProject[] {
  const sorted = rows.toSorted(
    (a, b) => b.lastActive - a.lastActive || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
  const shared = new Map<string, number>();
  for (const row of sorted) {
    const base = baseName(row.path).toLowerCase();
    shared.set(base, (shared.get(base) ?? 0) + 1);
  }
  const taken = new Set<string>();
  return sorted.map((row) => {
    const parts = row.path.split(/[\\/]/).filter(Boolean);
    const base = parts.at(-1) ?? row.path;
    let name = base;
    if ((shared.get(base.toLowerCase()) ?? 0) > 1 || GENERIC.has(base.toLowerCase())) {
      name = `${parts.at(-2) ?? ""}/${base}`;
    }
    if (taken.has(name.toLowerCase())) name = row.path;
    taken.add(name.toLowerCase());
    return {
      name,
      path: row.path,
      live_sessions: row.liveSessions,
      last_active: row.lastActive ? utcIsoSeconds(row.lastActive * 1000) : null,
      ...(row.titles ? { titles: row.titles } : {}),
    };
  });
}
