/**
 * `swarm.router`'s decision: where a prompt goes and why. A rule decides when one can; otherwise
 * one question is put to a model, and an answer that does not come or cannot be read is
 * "ambiguous" with the candidates, never a guess.
 */
import { ROUTE_PROMPT_SIGNATURE } from "@t3tools/tare-library/promptSignatures";
import {
  collapse,
  head,
  isRecord,
  pythonRegex,
  pythonRepr,
  pythonStr,
  strip,
  truthy,
} from "@t3tools/tare-supervisor/python";

import {
  candidate,
  candidates,
  distinctive,
  MAX_CANDIDATES,
  named,
  near,
  newName,
  proposed,
  resolveTarget,
  slugify,
  standing,
  startsNew,
  type Candidate,
  type KnownProject,
  type RouterWorld,
} from "./rules.ts";

export const MODEL_PROJECTS = 40;
export const PROMPT_CHARS = 4000;
const TITLES_PER_PROJECT = 3;

export type RouteKind = "project" | "new" | "ambiguous" | "none";

export interface Decision {
  readonly kind: RouteKind;
  /** For `new` a proposed name and path: nothing is created. */
  readonly project: string | null;
  readonly path: string | null;
  readonly candidates: ReadonlyArray<Candidate>;
  readonly reason: string;
}

/** The one question a decision may wait on; `answered` takes the model's text, or null for none. */
export interface ModelQuestion {
  readonly ask: string;
  readonly answered: (raw: string | null) => Decision;
}

const LEADING_AT = pythonRegex(String.raw`^\s*@([A-Za-z0-9][\w.-]*)(?=\s|$)\s*`);

const MODEL_PROMPT = (fields: { prompt: string; projects: string; named: string }) =>
  `${ROUTE_PROMPT_SIGNATURE}

Reply with one JSON object and nothing else. Do not use tools.

The prompt, exactly as it was typed:
<<<
${fields.prompt}
>>>

Projects Claude Code has been used in on this machine, most recently active first:
${fields.projects}
${fields.named}
Decide where the prompt should go:
- "project": it is work on one of the projects above, and you can say what in the prompt points at that project.
- "new": it asks to start something that none of those projects is.
- "none": it is not work for any project (a general question, small talk).
- "unsure": more than one project fits, or nothing in the prompt lets you tell. This is a correct answer and far better than a guess: a wrong choice starts work in the wrong repository.

{"choice": "project|new|none|unsure", "project": "<a name exactly as listed, or null>", "new_name": "<short-kebab-case directory name, or null>", "candidates": ["<names from the list that plausibly fit, best first>"], "why": "<one sentence a person can check>"}`;

export function buildPrompt(
  prompt: string,
  known: ReadonlyArray<KnownProject>,
  namedProjects: ReadonlyArray<KnownProject>,
  world: Pick<RouterWorld, "ordinary">,
): string {
  const lines = known.slice(0, MODEL_PROJECTS).map((project) => {
    const titles = (project.titles ?? []).filter(Boolean).slice(0, TITLES_PER_PROJECT);
    const recent =
      titles.length > 0
        ? `; recent sessions: ${titles.map((title) => `"${head(title, 80)}"`).join("; ")}`
        : "";
    return `- ${project.name} (${project.path}): ${standing(project)}${recent}`;
  });
  let namedLine = "";
  if (namedProjects.length > 0) {
    namedLine = `\nThe prompt mentions these by name: ${namedProjects.map((p) => p.name).join(", ")}\n`;
    const words = namedProjects.filter((p) => !distinctive(p.name, world)).map((p) => p.name);
    if (words.length > 0) {
      namedLine += `Of those, ${words.join(", ")} can also be read as an ordinary word: check which the prompt means.\n`;
    }
  }
  return MODEL_PROMPT({
    prompt: head(prompt, PROMPT_CHARS),
    projects: lines.join("\n") || "(none)",
    named: namedLine,
  });
}

/** The end of the JSON object that opens at `start`, or -1 when its braces never close. */
function objectEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}" && --depth === 0) {
      return i + 1;
    }
  }
  return -1;
}

/**
 * `router.parse`: the model's JSON object, from the first `{`. Only the first: an object that
 * does not decode is an answer that could not be read, and a later `{` would read a fragment of
 * a broken answer as the whole of a good one.
 */
export function parse(output: string): Record<string, unknown> | null {
  const start = output.indexOf("{");
  const end = start < 0 ? -1 : objectEnd(output, start);
  if (end < 0) return null;
  try {
    const data: unknown = JSON.parse(output.slice(start, end));
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

const said = (value: unknown) => (truthy(value) ? pythonStr(value) : "");
const reprOf = (value: unknown) =>
  typeof value === "string" ? pythonRepr(value) : pythonStr(value);

/**
 * A leading `@name` is an address only if it addresses something: a project (the name is taken
 * off the prompt), or a name close enough to one to be a slip (the prompt stays whole).
 */
export function address(
  prompt: string,
  target: string | null | undefined,
  known: ReadonlyArray<KnownProject>,
  world: Pick<RouterWorld, "home">,
): { readonly text: string; readonly target: string | null; readonly forced: boolean } {
  const text = strip(prompt);
  if (target && strip(target)) return { text, target, forced: true };
  const at = LEADING_AT.exec(text);
  const name = at?.[1];
  if (!at || name === undefined) return { text, target: null, forced: false };
  if (resolveTarget(name, known, world).hits.length > 0) {
    return { text: strip(text.slice(at[0].length)), target: name, forced: true };
  }
  return near(name, known).length > 0
    ? { text, target: name, forced: true }
    : { text, target: null, forced: false };
}

/** Where a prompt that is work for no one project goes: the folder the projects live in. */
function home(why: string, world: Pick<RouterWorld, "projectsRoot" | "rootEntries">): Decision {
  if (world.rootEntries === null) {
    return { kind: "none", project: null, path: null, candidates: [], reason: why };
  }
  const name = world.projectsRoot.split(/[\\/]/).findLast((part) => part !== "") ?? "";
  return {
    kind: "project",
    project: name,
    path: world.projectsRoot,
    candidates: [],
    reason: `${why}; it is for no one project, so it goes to ${name}, the folder that holds them all`,
  };
}

const undecided = (found: ReadonlyArray<Candidate>, reason: string): Decision => ({
  kind: "ambiguous",
  project: null,
  path: null,
  candidates: found,
  reason,
});

/** `router._decide`. `prompt` is already stripped and `target` already read off it by `address`. */
export function decide(input: {
  readonly prompt: string;
  readonly target: string | null;
  readonly forced: boolean;
  readonly known: ReadonlyArray<KnownProject>;
  readonly world: RouterWorld;
}): Decision | ModelQuestion {
  const { prompt, known, world } = input;
  if (!prompt) {
    // Before the forced target: `@vive` and nothing else names where, not what.
    return {
      kind: "none",
      project: null,
      path: null,
      candidates: [],
      reason: "the prompt is empty",
    };
  }

  if (input.forced) {
    const target = input.target ?? "";
    const { hits, how } = resolveTarget(target, known, world);
    const [hit] = hits;
    if (hits.length === 1 && hit) {
      return {
        kind: "project",
        project: hit.name,
        path: hit.path,
        candidates: [candidate(hit, how)],
        reason: how,
      };
    }
    if (hits.length > 0) {
      return undecided(
        hits.map((p) => candidate(p, `is called ${pythonRepr(target)}`)).slice(0, MAX_CANDIDATES),
        `${hits.length} projects are called ${pythonRepr(target)}; name one by path`,
      );
    }
    const close = near(target, known);
    return undecided(
      candidates(
        close.map((p) => candidate(p, `its name contains ${pythonRepr(target)}`)),
        close.length > 0 ? [] : known,
      ),
      `you named ${pythonRepr(target)}, and ${how || "no project is called that"}`,
    );
  }

  const namedProjects = named(prompt, known);
  const starts = startsNew(prompt);
  const [only] = namedProjects;

  if (namedProjects.length === 1 && only && !starts && distinctive(only.name, world)) {
    return {
      kind: "project",
      project: only.name,
      path: only.path,
      candidates: [candidate(only, "named in the prompt")],
      reason: `the prompt names ${only.name}`,
    };
  }
  if (starts && namedProjects.length === 0) {
    const made = proposed(newName(prompt), known, world);
    return {
      kind: "new",
      project: made.name,
      path: made.path,
      candidates: [],
      reason:
        "the prompt asks to start a new project and names no existing one; the path is proposed, not created",
    };
  }
  if (known.length === 0 && !starts) {
    // Nothing to choose between and nothing asked to be started: a model could only invent one.
    return home("no projects are known and the prompt does not ask to start one", world);
  }

  const namedFirst = namedProjects.map((p) =>
    candidate(
      p,
      distinctive(p.name, world)
        ? "named in the prompt"
        : "its name is in the prompt, but it is also an ordinary word",
    ),
  );
  const plausible = (runners: ReadonlyArray<KnownProject>) => [
    ...namedFirst,
    ...runners
      .filter((p) => !namedProjects.includes(p))
      .map((p) => candidate(p, "the model thought it plausible")),
  ];

  const answered = (raw: string | null): Decision => {
    if (raw === null) {
      return undecided(
        candidates(namedFirst, known),
        "no rule placed the prompt and the model could not be reached",
      );
    }
    const answer = parse(raw);
    const choice = strip(said(answer?.choice)).toLowerCase();
    if (answer === null || !["project", "new", "none", "unsure"].includes(choice)) {
      return undecided(
        candidates(namedFirst, known),
        "no rule placed the prompt and the model's answer could not be read",
      );
    }
    const why = collapse(said(answer.why)).replace(/\.+$/, "");
    const byName = new Map(known.map((p) => [p.name.toLowerCase(), p]));
    const runners: KnownProject[] = [];
    for (const name of Array.isArray(answer.candidates) ? answer.candidates : []) {
      const project = byName.get(strip(pythonStr(name)).toLowerCase());
      if (project && !runners.includes(project)) runners.push(project);
    }

    if (choice === "project") {
      const chosen = byName.get(strip(said(answer.project)).toLowerCase());
      if (chosen === undefined) {
        return undecided(
          candidates(plausible(runners), known),
          `the model named ${reprOf(answer.project ?? null)}, which is not a known project`,
        );
      }
      return {
        kind: "project",
        project: chosen.name,
        path: chosen.path,
        candidates: [
          candidate(chosen, why || "the model chose it"),
          ...runners.filter((p) => p !== chosen).map((p) => candidate(p, "the model's runner-up")),
        ].slice(0, MAX_CANDIDATES),
        reason: why ? `model: ${why}` : "the model chose it",
      };
    }
    if (choice === "new") {
      const made = proposed(slugify(said(answer.new_name), 6) || newName(prompt), known, world);
      return {
        kind: "new",
        project: made.name,
        path: made.path,
        candidates: runners
          .map((p) => candidate(p, "the model thought it plausible"))
          .slice(0, MAX_CANDIDATES),
        reason: `${why ? `model: ${why}` : "the model read it as starting something new"}; the path is proposed, not created`,
      };
    }
    if (choice === "none") {
      return home(why ? `model: ${why}` : "the model found no project it is work for", world);
    }
    const first = plausible(runners);
    return undecided(
      candidates(first, first.length > 0 ? [] : known),
      why ? `model: ${why}` : "the model could not tell which project",
    );
  };

  return { ask: buildPrompt(prompt, known, namedProjects, world), answered };
}
