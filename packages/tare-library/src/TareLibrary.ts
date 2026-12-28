/**
 * tare's memory and skills, in the files the Python tare keeps under `~/.claude` (`format.ts`).
 * Node has no `flock`: a decision is one `O_APPEND` line and pins are replaced by rename. Shelving
 * moves skills through tare's git-backed vault and SQLite index, so it stays with the Python.
 */
import type {
  TareAutonomyLevel,
  TareAutonomyState,
  TareCoverage,
  TareMemoryEntry,
  TareMemoryList,
  TareProposal,
  TareSkill,
  TareSkillList,
  TareSkillRuns,
} from "@t3tools/contracts/tareLibrary";
import { isTareLibraryError, TareLibraryError } from "@t3tools/contracts/tareLibrary";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as AutoKeep from "./autoKeep.ts";
import * as Autonomy from "./autonomy.ts";
import * as Coverage from "./coverage.ts";
import * as Format from "./format.ts";
import * as Links from "./links.ts";
import { readSkillRuns, readSkillUse, type SkillUse } from "./tareIndex.ts";
import * as Tidy from "./tidy.ts";

const KINDS = ["finding", "preference", "supersede", "contest"] as const;
const RECENT_MS = 30 * 24 * 60 * 60_000;
const MIN_OFFERS = 3;
// The injection log only grows. Its tail is read: past this, "never read" is not reported.
const COVERAGE_LOG_BYTES = 8 * 1024 * 1024;
const COVERAGE_FRESH_MS = 10_000;

export interface TareLibraryOptions {
  /** The Claude Code config directory: `TARE_HOME`, else `~/.claude`, as `paths.claude_home`. */
  readonly claudeHome: string;
}

/** A journal line read as `proposals.Proposal`, its decision applied. */
export interface Proposal {
  id: string;
  kind: string;
  text: string;
  at: number;
  when: string[];
  scope: string;
  projects: string[];
  tools: string[];
  tags: string[];
  why: string;
  how: string;
  target: string;
  source: string;
  excerpt: string;
  by: string;
  duplicate_of: string;
  status: string;
  reason: string;
  written: string;
  unsupported: string[];
  evidence_sha: string;
  commit: string;
  files: Record<string, string>;
  merged_into: string;
  also: Array<{ id: string; text: string; by: string; source: string; excerpt: string }>;
  /** Further conversations that showed it when it was filed, beyond `source`. */
  seen: string[];
  /** (computed) Every conversation that raised it, or a proposal folded into it. */
  sources: string[];
}

/**
 * The conversations one journal line stands for; a line that names none is one of its own. Told
 * apart by what they are filed as, so a conversation an agent proposed from (`t3:<thread>`) and
 * the learner then read (its Claude session id) counts twice: nothing here maps one to the other.
 */
const raisedIn = (p: Pick<Proposal, "id" | "source" | "seen">) => {
  const named = [...new Set([p.source, ...p.seen].filter(Boolean))];
  return named.length > 0 ? named : [`#${p.id}`];
};

const str = (value: unknown, fallback = "") => (typeof value === "string" ? value : fallback);
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

function readProposal(raw: Record<string, unknown>): Proposal | null {
  // `Proposal(**raw)` in the Python fails without these, so such a line never reaches anyone.
  if (typeof raw.id !== "string" || typeof raw.kind !== "string" || typeof raw.text !== "string") {
    return null;
  }
  const files =
    raw.files && typeof raw.files === "object" && !Array.isArray(raw.files)
      ? Object.fromEntries(
          Object.entries(raw.files).filter((e): e is [string, string] => typeof e[1] === "string"),
        )
      : {};
  const seen = strings(raw.seen);
  return {
    seen,
    sources: raisedIn({ id: raw.id, source: str(raw.source), seen }),
    id: raw.id,
    kind: raw.kind,
    text: raw.text,
    at: typeof raw.at === "number" ? raw.at : 0,
    when: strings(raw.when),
    scope: str(raw.scope, "project"),
    projects: strings(raw.projects),
    tools: strings(raw.tools),
    tags: strings(raw.tags),
    why: str(raw.why),
    how: str(raw.how),
    target: str(raw.target),
    source: str(raw.source),
    excerpt: str(raw.excerpt),
    by: str(raw.by),
    duplicate_of: str(raw.duplicate_of),
    status: str(raw.status, "pending"),
    reason: str(raw.reason),
    written: str(raw.written),
    unsupported: strings(raw.unsupported),
    evidence_sha: str(raw.evidence_sha),
    commit: str(raw.commit),
    files,
    merged_into: str(raw.merged_into),
    also: [],
  };
}

/** `proposals._read`: one JSON object per line; a torn or foreign line is skipped. */
const readJsonLines = (text: string) =>
  text.split(/\r?\n|\r/).flatMap((line) => {
    const value = Format.parseJsonObject(line);
    return value ? [value] : [];
  });

const traitField = (trait: Format.TraitKind | null) => (trait ? { trait } : {});

export const toProposalView = (p: Proposal): TareProposal => ({
  id: p.id,
  kind: (KINDS as ReadonlyArray<string>).includes(p.kind)
    ? (p.kind as TareProposal["kind"])
    : "finding",
  text: p.text,
  at: p.at,
  when: p.when,
  scope: p.scope,
  projects: p.projects,
  tools: p.tools,
  why: p.why,
  how: p.how,
  target: p.target,
  source: p.source,
  excerpt: p.excerpt,
  by: p.by,
  duplicateOf: p.duplicate_of,
  unsupported: p.unsupported,
  also: p.also,
  ...traitField(Format.traitOfTags(p.tags)),
  sightings: p.sources.length,
});

/** A SKILL.md's or agent's `name` and `description`, folded YAML included. */
function readCapabilityFront(text: string) {
  const split = Format.splitFrontmatter(text);
  if (!split) return { name: "", description: "" };
  const name = Format.prefsScalar(split.front, "name").replace(/^["']|["']$/g, "");
  let description = Format.prefsScalar(split.front, "description");
  if (/^[>|][+-]?$/.test(description)) {
    const lines = split.front.split("\n");
    const at = lines.findIndex((line) => line.startsWith("description:"));
    const folded: string[] = [];
    for (const line of lines.slice(at + 1)) {
      if (!/^\s/.test(line)) break;
      folded.push(line.trim());
    }
    description = folded.join(" ");
  }
  return { name, description: description.replace(/^["']|["']$/g, "").trim() };
}

export class TareLibrary extends Context.Service<
  TareLibrary,
  {
    /** Findings and preferences on disk, with the proposals waiting for a decision. */
    readonly listMemory: Effect.Effect<TareMemoryList, TareLibraryError>;
    readonly listProposals: Effect.Effect<ReadonlyArray<TareProposal>, TareLibraryError>;
    readonly listSkills: Effect.Effect<TareSkillList, TareLibraryError>;
    /** The newest runs of the skill or agent with this `TareSkill.id`, newest first. */
    readonly skillRuns: (id: string) => Effect.Effect<TareSkillRuns, TareLibraryError>;
    /**
     * Per project, what is held and how much of it is read. `aliases` is
     * `Coverage.projectAliases`: it folds a worktree's entries into its repository's row.
     */
    readonly coverage: (
      aliases: ReadonlyMap<string, string>,
    ) => Effect.Effect<TareCoverage, TareLibraryError>;
    /** Still true: active again, dated, review pushed on, pin dropped (`lifecycle.confirm`). */
    readonly confirm: (name: string) => Effect.Effect<void, TareLibraryError>;
    readonly archive: (name: string, reason: string) => Effect.Effect<void, TareLibraryError>;
    /** Write `[[to]]` into the closing `See also` of the finding `from`. */
    readonly link: (input: {
      readonly from: string;
      readonly to: string;
    }) => Effect.Effect<void, TareLibraryError>;
    /** Take that link back out. One written into a sentence is refused: it is the author's. */
    readonly unlink: (input: {
      readonly from: string;
      readonly to: string;
    }) => Effect.Effect<void, TareLibraryError>;
    /** Write what a proposal says (`proposals.accept`). */
    readonly keep: (id: string) => Effect.Effect<void, TareLibraryError>;
    /**
     * Keep every waiting finding and preference that `MEMORY_SIGHTINGS` conversations have shown
     * and the screen lets through (`AutoKeep.heldBack`), as `keep` would; the ids kept. One that
     * cannot be written stays waiting, where the developer is shown why.
     */
    readonly keepRepeated: Effect.Effect<ReadonlyArray<string>, TareLibraryError>;
    /**
     * Merge saved entries that say the same thing in the same place (`Tidy.planMerges`): the one
     * that stays takes the other's evidence, links and terms, and the other is archived with the
     * reason. Only entries `keepRepeated` saved and nobody has written since are changed.
     */
    readonly tidy: Effect.Effect<ReadonlyArray<Tidy.TidyMerge>, TareLibraryError>;
    /** Keep it in the developer's words (`proposals.revise`). */
    readonly keepRevised: (
      id: string,
      text: string,
      notes: string,
    ) => Effect.Effect<void, TareLibraryError>;
    readonly reject: (id: string, reason: string) => Effect.Effect<void, TareLibraryError>;
    /**
     * `scope`'s dial, and `sessionId`'s level when given: what the `Stop` hook would act on now.
     * A null scope reads the dial every conversation with no project follows.
     */
    readonly readAutonomy: (input: {
      readonly sessionId: string | null;
      readonly scope: string | null;
    }) => Effect.Effect<TareAutonomyState, TareLibraryError>;
    /**
     * Turn `scope`'s dial (`autonomy.set_panel_level`), joining `join` to the panel under that
     * scope as the console does.
     */
    readonly setAutonomyDial: (input: {
      readonly level: TareAutonomyLevel;
      readonly join: ReadonlyArray<string>;
      readonly scope: string | null;
      /** Sessions whose own level is dropped when it is above `level`, so they follow the dial. */
      readonly lower?: ReadonlyArray<string>;
    }) => Effect.Effect<void, TareLibraryError>;
  }
>()("@t3tools/tare-library/TareLibrary") {}

const fail = (operation: string, reason: TareLibraryError["reason"], detail: string) =>
  new TareLibraryError({ operation, reason, detail });

/** How many of a skill's runs its detail shows. */
const SKILL_RUNS_SHOWN = 5;

/** How much of a transcript is read to find where its session ran. */
const RUN_HEAD_BYTES = 64 * 1024;

const io = (operation: string) => (cause: unknown) =>
  new TareLibraryError({
    operation,
    reason: "io",
    detail: "tare's files could not be read or written.",
    cause,
  });

const makeStore = Effect.fn("TareLibrary.makeStore")(function* (options: TareLibraryOptions) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = options.claudeHome;
  const brainDir = path.join(home, "brain");
  const findingsDir = path.join(brainDir, "findings");
  const prefsDir = path.join(brainDir, "preferences");
  const journalPath = path.join(brainDir, "proposals.jsonl");
  const decisionsPath = path.join(brainDir, "decisions.jsonl");
  // Not the proposals journal: the Python would read a kind it does not know as a `supersede`.
  const linkDecisionsPath = path.join(brainDir, "link-decisions.jsonl");
  const tareDir = path.join(home, "tare");
  const pinsPath = path.join(tareDir, "pins.json");
  const pinsWrites = yield* Semaphore.make(1);

  const readIfPresent = (file: string) =>
    fs.readFileString(file).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound" ? Effect.succeedNone : Effect.fail(error),
      }),
    );

  const listMarkdown = (dir: string) =>
    fs.readDirectory(dir).pipe(
      Effect.map((names) => names.filter((name) => name.endsWith(".md")).toSorted()),
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound" ? Effect.succeed([] as string[]) : Effect.fail(error),
      }),
    );

  const fileDay = (file: string, fallback: number) =>
    fs.stat(file).pipe(
      Effect.map((info) =>
        Format.localDay(
          Option.match(info.mtime, { onNone: () => fallback, onSome: (at) => at.getTime() }),
        ),
      ),
      Effect.orElseSucceed(() => Format.localDay(fallback)),
    );

  const today = Clock.currentTimeMillis.pipe(Effect.map(Format.localDay));

  const allProposals = Effect.gen(function* () {
    const decided = new Map<string, Record<string, unknown>>();
    for (const d of readJsonLines(
      Option.getOrElse(yield* readIfPresent(decisionsPath), () => ""),
    )) {
      if (typeof d.id === "string") decided.set(d.id, d);
    }
    const journal = Option.getOrElse(yield* readIfPresent(journalPath), () => "");
    return readJsonLines(journal).flatMap((raw) => {
      const p = readProposal(raw);
      if (!p) return [];
      const d = decided.get(p.id);
      if (d) {
        p.status = str(d.status, p.status);
        p.reason = str(d.reason);
        p.written = str(d.written);
        if (typeof d.text === "string" && d.text) p.text = d.text;
      }
      return [p];
    });
  });

  /** `proposals.pending`: one card per subject, folded proposals riding on their card. */
  const pendingCards = (all: ReadonlyArray<Proposal>) => {
    const waiting = all
      .filter((p) => p.status === "pending")
      .map((p) => ({ ...p, also: [], sources: raisedIn(p) }));
    const cards = new Map<string, Proposal>();
    for (const p of waiting) if (!p.merged_into) cards.set(p.id, p);
    for (const p of waiting) {
      const head = cards.get(p.merged_into);
      if (head) {
        head.also.push({ id: p.id, text: p.text, by: p.by, source: p.source, excerpt: p.excerpt });
        head.sources = [...new Set([...head.sources, ...p.sources])];
      } else if (p.merged_into) {
        p.merged_into = "";
        cards.set(p.id, p);
      }
    }
    return [...cards.values()];
  };

  const getProposal = Effect.fn("TareLibrary.getProposal")(function* (
    operation: string,
    ref: string,
  ) {
    const wanted = ref.trim();
    const all = yield* allProposals;
    const hits = wanted ? all.filter((p) => p.id.startsWith(wanted)) : [];
    if (hits.length !== 1) {
      return yield* fail(
        operation,
        hits.length === 0 ? "not-found" : "invalid",
        hits.length === 0
          ? "No proposal has that id."
          : `That id matches ${hits.length} proposals; give more of it.`,
      );
    }
    return { proposal: hits[0]!, all };
  });

  const appendDecision = (record: Record<string, unknown>) =>
    fs
      .makeDirectory(brainDir, { recursive: true })
      .pipe(
        Effect.andThen(
          fs.writeFileString(decisionsPath, `${Format.pythonJson(record)}\n`, { flag: "a" }),
        ),
      );

  /** `lifecycle.find`: a finding first, then a preference, by file name. */
  const findEntry = Effect.fn("TareLibrary.findEntry")(function* (operation: string, name: string) {
    if (!/^[^./\\\p{Cc}][^/\\\p{Cc}]*$/u.test(name)) {
      return yield* fail(operation, "invalid", "That is not the name of a finding or preference.");
    }
    for (const dir of [findingsDir, prefsDir]) {
      const file = path.join(dir, `${name}.md`);
      if (yield* fs.exists(file)) return file;
    }
    return yield* fail(operation, "not-found", `No finding or preference is called ${name}.`);
  });

  /** `receipts._load`: a missing or damaged file reads as no pins. */
  const readPins = readIfPresent(pinsPath).pipe(
    Effect.map((text) => (Option.isSome(text) ? (Format.parseJsonObject(text.value) ?? {}) : {})),
    Effect.orElseSucceed((): Record<string, unknown> => ({})),
  );

  const updatePins = Effect.fn("TareLibrary.updatePins")(function* (
    change: (pins: Record<string, unknown>) => void,
  ) {
    yield* fs.makeDirectory(tareDir, { recursive: true });
    // The Python opens this to flock it; it is created (empty) the same way here.
    yield* fs.writeFileString(path.join(tareDir, "pins.lock"), "");
    const pins = yield* readPins;
    change(pins);
    const tmp = path.join(tareDir, "pins.tmp");
    yield* fs.writeFileString(tmp, Format.pythonJsonIndented(pins));
    yield* fs.rename(tmp, pinsPath);
  }, pinsWrites.withPermits(1));

  /** `lifecycle.set_status`. */
  const setStatus = Effect.fn("TareLibrary.setStatus")(function* (
    operation: string,
    name: string,
    status: "active" | "contested" | "archived",
    note: string,
  ) {
    const file = yield* findEntry(operation, name);
    let text = yield* fs.readFileString(file);
    text = Format.setFrontmatterKey(text, "status", status);
    text = Format.setFrontmatterKey(text, "status_note", status !== "active" ? note : "");
    if (status === "active") {
      const day = yield* today;
      text = Format.setFrontmatterKey(text, "last_confirmed", Format.formatDay(day));
      const scope = /^scope:\s*(\w+)/m.exec(text)?.[1] ?? "project";
      text = Format.setFrontmatterKey(text, "review_by", Format.reviewAfter(scope, day));
    }
    yield* fs.writeFileString(file, text);
    return file;
  });

  /** `prefs.remember`: validated, merged into the same choice, or refused. */
  const remember = Effect.fn("TareLibrary.remember")(function* (
    operation: string,
    p: {
      readonly text: string;
      readonly when: ReadonlyArray<string>;
      readonly scope: string;
      readonly tools: ReadonlyArray<string>;
      readonly projects: ReadonlyArray<string>;
      readonly source: string;
      readonly name?: string;
      /** A trait is always on, so it alone may have no term. Only a kept proposal sets this. */
      readonly trait?: Format.TraitKind | null;
    },
  ) {
    const body = p.text.trim();
    if (!body) return yield* fail(operation, "invalid", "A preference needs the choice itself.");
    const terms = Format.cleanTerms(p.when);
    if (terms.length === 0 && !p.trait) {
      return yield* fail(operation, "invalid", "A preference needs a term saying when it applies.");
    }
    const unmatchable = terms.filter((t) => !Format.termCanMatch(t));
    if (unmatchable.length > 0) {
      return yield* fail(
        operation,
        "invalid",
        `No letters or digits to match on in: ${unmatchable.join(", ")}`,
      );
    }
    if (!(Format.SCOPES as ReadonlyArray<string>).includes(p.scope)) {
      return yield* fail(operation, "invalid", `Scope must be universal, tool or project.`);
    }
    const toolNames = Format.cleanTerms(p.tools);
    const projectNames = Format.cleanTerms(p.projects);
    const short = [...terms, ...(p.scope === "tool" ? toolNames : [])].filter(
      (t) => t.replace(/[^A-Za-z0-9]/g, "").length < Format.MIN_TERM_CHARS,
    );
    if (short.length > 0) {
      return yield* fail(
        operation,
        "invalid",
        `Too short to tell from an ordinary word: ${short.join(", ")}`,
      );
    }
    if (p.scope === "project" && projectNames.length === 0) {
      return yield* fail(
        operation,
        "invalid",
        "A project-scoped preference has to name its project.",
      );
    }
    const slug = Format.preferenceSlug(p.name || body);
    if (!slug) return yield* fail(operation, "invalid", "Could not derive a name for it.");
    const file = path.join(prefsDir, `${slug}.md`);
    const original = yield* readIfPresent(file);
    if (Option.isSome(original)) {
      const existing = Format.parsePreference(slug, original.value);
      if (!existing) {
        return yield* fail(operation, "conflict", `${slug}.md exists and is not a preference.`);
      }
      if (existing.body.trim() !== body) {
        return yield* fail(
          operation,
          "conflict",
          `A different preference is already saved as ${slug}. Edit that one instead.`,
        );
      }
      const differs: string[] = [];
      if (p.scope !== existing.scope) differs.push(`scope is ${existing.scope}, not ${p.scope}`);
      for (const [label, asked, have] of [
        ["tools", toolNames, existing.tools],
        ["projects", projectNames, existing.projects],
      ] as const) {
        const added = asked.filter((a) => !have.some((h) => h.toLowerCase() === a.toLowerCase()));
        if (added.length > 0 && differs.length === 0) {
          differs.push(`${label} are [${have.join(", ")}], without ${added.join(", ")}`);
        }
      }
      if (differs.length > 0) {
        return yield* fail(
          operation,
          "conflict",
          `This choice is already saved as ${slug} and applies differently: its ${differs.join("; its ")}.`,
        );
      }
      const merged = Format.cleanTerms([...existing.appliesWhen, ...terms]);
      if (merged.join("\u0000") !== existing.appliesWhen.join("\u0000")) {
        yield* fs.writeFileString(file, Format.replaceAppliesWhen(original.value, merged));
      }
      return file;
    }
    yield* fs.makeDirectory(prefsDir, { recursive: true });
    const now = yield* Clock.currentTimeMillis;
    yield* fs.writeFileString(
      file,
      Format.renderPreferenceFile({
        name: slug,
        scope: p.scope,
        appliesWhen: terms,
        tools: toolNames,
        projects: projectNames,
        learned: Format.utcMonth(now),
        source: p.source.replace(/\s+/g, " ").trim(),
        body,
      }),
    );
    return file;
  });

  /** `proposals._receipt`: date a preference's evidence and pin the files the claim names. */
  const receipt = Effect.fn("TareLibrary.receipt")(function* (file: string, p: Proposal) {
    const day = yield* today;
    if (p.kind === "preference") {
      let text = yield* fs.readFileString(file);
      if (p.evidence_sha) text = Format.setFrontmatterKey(text, "evidence_sha", p.evidence_sha);
      if (p.commit) text = Format.setFrontmatterKey(text, "commit", p.commit);
      text = Format.setFrontmatterKey(text, "review_by", Format.reviewAfter(p.scope, day));
      yield* fs.writeFileString(file, text);
    }
    const files = Object.fromEntries(Object.entries(p.files).filter(([, blob]) => blob));
    const stem = path.basename(file, ".md");
    if (!stem || Object.keys(files).length === 0) return;
    const now = yield* Clock.currentTimeMillis;
    yield* updatePins((pins) => {
      pins[stem] = { files, commit: p.commit, at: Format.utcIsoSeconds(now) };
    });
  });

  const writeFinding = Effect.fn("TareLibrary.writeFinding")(function* (
    operation: string,
    p: Proposal,
  ) {
    const name = Format.findingSlug(p.text);
    const file = path.join(findingsDir, `${name}.md`);
    if (!name) return yield* fail(operation, "invalid", "Could not derive a name for it.");
    if (yield* fs.exists(file)) {
      return yield* fail(operation, "conflict", `A finding is already saved as ${name}.`);
    }
    const day = yield* today;
    yield* fs.makeDirectory(findingsDir, { recursive: true });
    yield* fs.writeFileString(
      file,
      Format.renderFindingFile({
        name,
        scope: p.scope,
        tools: p.tools,
        projects: p.projects,
        tags: p.tags,
        source: p.source,
        accepted: Format.formatDay(day),
        reviewBy: Format.reviewAfter(p.scope, day),
        evidenceSha: p.evidence_sha,
        commit: p.commit,
        text: p.text,
        why: p.why,
        how: p.how,
        excerpt: p.excerpt,
      }),
    );
    return file;
  });

  const supersede = Effect.fn("TareLibrary.supersede")(function* (
    operation: string,
    target: string,
    by: string,
  ) {
    const file = yield* findEntry(operation, target);
    const text = yield* fs.readFileString(file);
    yield* fs.writeFileString(file, Format.setSuperseded(text, by));
    return file;
  });

  /** `proposals.accept`, with `revision` when the developer kept it in their own words. */
  const accept = Effect.fn("TareLibrary.accept")(function* (
    operation: string,
    p: Proposal,
    all: ReadonlyArray<Proposal>,
    revision?: { readonly text: string; readonly notes: string; readonly original: string },
    /** Nobody was asked. The Python reads a decision by key, so one more is ignored there. */
    automatic = false,
  ) {
    if (p.status !== "pending") {
      return yield* fail(operation, "decided", `That proposal was already ${p.status}.`);
    }
    if (p.merged_into) {
      return yield* fail(
        operation,
        "decided",
        `That proposal is part of ${p.merged_into.slice(0, 8)}; decide that one.`,
      );
    }
    let written: string;
    if (p.kind === "finding") {
      written = yield* writeFinding(operation, p);
    } else if (p.kind === "preference") {
      const text =
        p.text +
        (p.why ? `\n\n**Why:** ${p.why}` : "") +
        (p.how ? `\n\n**How to apply:** ${p.how}` : "");
      const trait = Format.traitOfTags(p.tags);
      written = yield* remember(operation, { ...p, text, trait });
      if (trait) {
        // Written after the render, as the receipt is, so the file's other lines stay the Python's.
        const day = Format.formatDay(yield* today);
        const kept = Format.setFrontmatterKey(yield* fs.readFileString(written), "trait", trait);
        yield* fs.writeFileString(written, Format.setFrontmatterKey(kept, "accepted", day));
      }
    } else if (p.kind === "contest") {
      written = yield* setStatus(operation, p.target, "contested", p.text);
    } else if (p.kind === "supersede") {
      written = yield* supersede(operation, p.target, p.text.trim());
    } else {
      return yield* fail(operation, "invalid", `tare does not know a ${p.kind} proposal.`);
    }
    if (p.kind === "finding" || p.kind === "preference") {
      // The Python writes the entry first and lets a failed pin go: it is taken on first use.
      yield* receipt(written, p).pipe(Effect.ignore);
    }
    const at = new Format.PyFloat((yield* Clock.currentTimeMillis) / 1000);
    yield* appendDecision({
      id: p.id,
      status: "accepted",
      at,
      written,
      ...revision,
      ...(automatic ? { auto: true } : {}),
    });
    for (const q of all) {
      if (q.status === "pending" && q.merged_into === p.id) {
        yield* appendDecision({
          id: q.id,
          status: "accepted",
          at,
          written,
          reason: `with ${p.id.slice(0, 8)}`,
        });
      }
    }
  });

  let linkMemo: { readonly key: string; readonly found: ReadonlyArray<Links.Suggestion> } | null =
    null;

  /**
   * Links tare would add between findings, most alike first. A pair the developer has decided,
   * either way, is never suggested again, so a link they later delete stays deleted.
   */
  const linkSuggestions = Effect.fn("TareLibrary.linkSuggestions")(function* (
    findings: ReadonlyArray<Links.Linkable>,
  ) {
    const decisions = Option.getOrElse(yield* readIfPresent(linkDecisionsPath), () => "");
    const key = `${decisions.length}\u0000${findings
      .map((f) => `${f.name}\u0000${f.status}\u0000${f.supersededBy ?? ""}\u0000${f.body}`)
      .join("\u0001")}`;
    if (linkMemo?.key === key) return linkMemo.found;
    const decided = new Set(
      readJsonLines(decisions).flatMap((d) =>
        typeof d.from === "string" && typeof d.to === "string"
          ? [Links.refusedKey(d.from, d.to)]
          : [],
      ),
    );
    const found = Links.suggest(findings, decided);
    linkMemo = { key, found };
    return found;
  });

  const loadLinkable = Effect.gen(function* () {
    const findings: Links.Linkable[] = [];
    for (const fileName of yield* listMarkdown(findingsDir)) {
      const text = yield* fs.readFileString(path.join(findingsDir, fileName)).pipe(Effect.option);
      const stem = fileName.slice(0, -3);
      const item = Option.isSome(text) ? Format.parseFinding(stem, text.value) : null;
      if (item) findings.push({ ...item, name: stem });
    }
    return findings;
  });

  /** The suggestion with this id, if it still stands. */
  const findLinkSuggestion = Effect.fn("TareLibrary.findLinkSuggestion")(function* (id: string) {
    if (!/^[0-9a-f]{40}$/.test(id.trim())) return null;
    const found = yield* linkSuggestions(yield* loadLinkable);
    return found.find((suggestion) => suggestion.id === id.trim()) ?? null;
  });

  const decideLink = Effect.fn("TareLibrary.decideLink")(function* (
    suggestion: Links.Suggestion,
    status: "accepted" | "rejected",
    reason: string,
  ) {
    if (status === "accepted") {
      const file = path.join(findingsDir, `${suggestion.from}.md`);
      const text = yield* fs.readFileString(file);
      yield* fs.writeFileString(file, Links.withLink(text, suggestion.to));
    }
    yield* noteLinkDecision(suggestion.from, suggestion.to, status, reason);
  });

  /** A pair once decided is never suggested again, whichever way the decision went. */
  const noteLinkDecision = Effect.fn("TareLibrary.noteLinkDecision")(function* (
    from: string,
    to: string,
    status: "accepted" | "rejected",
    reason: string,
  ) {
    const at = new Format.PyFloat((yield* Clock.currentTimeMillis) / 1000);
    yield* fs.makeDirectory(brainDir, { recursive: true });
    yield* fs.writeFileString(
      linkDecisionsPath,
      `${Format.pythonJson({ from, to, status, at, ...(reason ? { reason } : {}) })}\n`,
      { flag: "a" },
    );
  });

  const listProposals = allProposals.pipe(
    Effect.map((all) => pendingCards(all).map(toProposalView)),
    Effect.mapError(io("listProposals")),
    Effect.withSpan("TareLibrary.listProposals"),
  );

  /** How often each entry was put in front of a prompt, ever and in the last 30 days. */
  const injectionCounts = Effect.fn("TareLibrary.injectionCounts")(function* (now: number) {
    const injected = new Map<string, { total: number; recent: number }>();
    const log = Option.getOrElse(
      yield* readIfPresent(path.join(tareDir, "injections.jsonl")),
      () => "",
    );
    for (const line of readJsonLines(log)) {
      const at = Date.parse(str(line.at));
      for (const name of strings(line.names)) {
        const count = injected.get(name) ?? { total: 0, recent: 0 };
        count.total += 1;
        if (!Number.isNaN(at) && now - at <= RECENT_MS) count.recent += 1;
        injected.set(name, count);
      }
    }
    return injected;
  });

  /** Every finding and preference on disk, with when its file was last written. */
  const savedEntries = Effect.gen(function* () {
    const saved: Array<{
      readonly stem: string;
      readonly file: string;
      readonly item: Format.Finding | Format.Preference;
      readonly modifiedMs: number;
    }> = [];
    for (const [dir, kind] of [
      [findingsDir, "finding"],
      [prefsDir, "preference"],
    ] as const) {
      for (const fileName of yield* listMarkdown(dir)) {
        const file = path.join(dir, fileName);
        const text = yield* fs.readFileString(file).pipe(Effect.option);
        if (Option.isNone(text)) continue;
        const stem = fileName.slice(0, -3);
        const item =
          kind === "finding"
            ? Format.parseFinding(stem, text.value)
            : Format.parsePreference(stem, text.value);
        const info = yield* fs.stat(file).pipe(Effect.option);
        if (!item || Option.isNone(info)) continue;
        const modifiedMs = Option.match(info.value.mtime, {
          onNone: () => Number.POSITIVE_INFINITY,
          onSome: (at) => at.getTime(),
        });
        saved.push({ stem, file, item, modifiedMs });
      }
    }
    return saved;
  });

  const listMemory = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const day = Format.localDay(now);
    const all = yield* allProposals;
    const evidenceFromProposal = new Map<string, Proposal>();
    for (const p of all) {
      if (p.status === "accepted" && p.written && p.excerpt) {
        evidenceFromProposal.set(path.basename(p.written, ".md"), p);
      }
    }
    // A preference's file says only the month it was learned; the decision that wrote it says the day.
    const keptDay = new Map<string, string>();
    for (const d of readJsonLines(
      Option.getOrElse(yield* readIfPresent(decisionsPath), () => ""),
    )) {
      const stem = path.basename(str(d.written), ".md");
      if (d.status !== "accepted" || !stem || typeof d.at !== "number" || keptDay.has(stem)) {
        continue;
      }
      keptDay.set(stem, Format.formatDay(Format.localDay(d.at * 1000)));
    }
    const injected = yield* injectionCounts(now);
    const entries: Array<Omit<TareMemoryEntry, "backlinks">> = [];
    const linkable: Links.Linkable[] = [];
    for (const [dir, kind] of [
      [findingsDir, "finding"],
      [prefsDir, "preference"],
    ] as const) {
      for (const fileName of yield* listMarkdown(dir)) {
        const file = path.join(dir, fileName);
        const text = yield* fs.readFileString(file).pipe(Effect.option);
        if (Option.isNone(text)) continue;
        const stem = fileName.slice(0, -3);
        const item =
          kind === "finding"
            ? Format.parseFinding(stem, text.value)
            : Format.parsePreference(stem, text.value);
        if (!item) continue;
        if (item.kind === "finding") linkable.push({ ...item, name: stem });
        const reviewBy = Format.reviewDate(item, yield* fileDay(file, now));
        const proposal = evidenceFromProposal.get(stem);
        const counts = injected.get(item.name) ?? { total: 0, recent: 0 };
        const status = (["active", "contested", "archived"] as const).find(
          (s) => s === item.status,
        );
        entries.push({
          // Actions find an entry by its file name, which is also what the Python matches.
          name: stem,
          kind,
          path: file,
          summary: item.summary,
          body: item.body,
          scope: item.scope,
          projects: item.projects,
          tools: item.tools,
          appliesWhen: item.kind === "preference" ? item.appliesWhen : [],
          status: status ?? "active",
          statusNote: item.statusNote,
          confidence: item.kind === "finding" ? item.confidence : null,
          supersededBy: item.supersededBy,
          evidence:
            (item.kind === "finding" ? Format.evidenceInBody(item.body) : null) ??
            proposal?.excerpt ??
            null,
          source: item.source || proposal?.source || "",
          commit: item.commit || proposal?.commit || null,
          savedOn:
            item.accepted ||
            (kind === "preference" && keptDay.get(stem)?.startsWith(item.learned)
              ? keptDay.get(stem)
              : item.learned) ||
            null,
          lastConfirmed: item.lastConfirmed || null,
          reviewBy,
          due: item.status !== "archived" && reviewBy <= Format.formatDay(day),
          injected: counts.total,
          injectedRecently: counts.recent,
          links: item.kind === "finding" ? item.links.filter((link) => link !== stem) : [],
          ...traitField(item.kind === "preference" ? item.trait : null),
        });
      }
    }
    const backlinks = Links.backlinks(linkable);
    const byName = new Map(linkable.map((finding) => [finding.name, finding]));
    const linkCards = (yield* linkSuggestions(linkable))
      .slice(0, Links.SUGGESTION_CAP)
      .flatMap((suggestion): TareProposal[] => {
        const from = byName.get(suggestion.from);
        const to = byName.get(suggestion.to);
        if (!from || !to) return [];
        return [
          {
            id: suggestion.id,
            kind: "link",
            text: to.name,
            at: Math.floor(now / 1000),
            when: [],
            scope: from.scope,
            projects: [...from.projects],
            tools: [...from.tools],
            why: "",
            how: "",
            target: from.name,
            source: "",
            excerpt: to.summary,
            by: "tare",
            duplicateOf: "",
            unsupported: [],
            also: [],
          },
        ];
      });
    return {
      entries: entries.map((entry) => ({
        ...entry,
        backlinks: entry.kind === "finding" ? (backlinks.get(entry.name) ?? []) : [],
      })),
      proposals: [...pendingCards(all).map(toProposalView), ...linkCards],
    };
  }).pipe(Effect.mapError(io("listMemory")), Effect.withSpan("TareLibrary.listMemory"));

  const readLogTail = Effect.fn("TareLibrary.readLogTail")(function* (file: string) {
    const info = yield* fs.stat(file).pipe(Effect.option);
    if (Option.isNone(info)) return { text: null, truncated: false };
    const size = Number(info.value.size);
    const truncated = size > COVERAGE_LOG_BYTES;
    const chunks = yield* Stream.runCollect(
      fs.stream(file, { offset: Math.max(0, size - COVERAGE_LOG_BYTES) }),
    );
    return { text: Buffer.concat(chunks).toString("utf8"), truncated };
  });

  let coverageMemo: {
    readonly at: number;
    readonly facts: Omit<Parameters<typeof Coverage.coverageRows>[0], "aliases" | "nowMs">;
  } | null = null;

  /** Everything `coverage` reads from disk, kept for a moment: the page asks again on each visit. */
  const coverageFacts = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (coverageMemo !== null && now - coverageMemo.at < COVERAGE_FRESH_MS) {
      return coverageMemo.facts;
    }
    const all = yield* allProposals;
    const decidedAt = new Map<string, number>();
    for (const d of readJsonLines(
      Option.getOrElse(yield* readIfPresent(decisionsPath), () => ""),
    )) {
      if (typeof d.id === "string" && typeof d.at === "number") decidedAt.set(d.id, d.at);
    }
    // A preference's file keeps only the month it was learned; its kept proposal has the day.
    const keptOn = new Map<string, string>();
    for (const p of all) {
      const at = decidedAt.get(p.id);
      if (p.status !== "accepted" || !p.written || at === undefined) continue;
      if (p.kind !== "finding" && p.kind !== "preference") continue;
      const stem = path.basename(p.written, ".md");
      const day = Format.formatDay(Format.localDay(at * 1000));
      if ((keptOn.get(stem) ?? day) >= day) keptOn.set(stem, day);
    }
    const entries: Coverage.CoverageEntry[] = [];
    for (const [dir, kind] of [
      [findingsDir, "finding"],
      [prefsDir, "preference"],
    ] as const) {
      for (const fileName of yield* listMarkdown(dir)) {
        const text = yield* fs.readFileString(path.join(dir, fileName)).pipe(Effect.option);
        if (Option.isNone(text)) continue;
        const stem = fileName.slice(0, -3);
        const item =
          kind === "finding"
            ? Format.parseFinding(stem, text.value)
            : Format.parsePreference(stem, text.value);
        if (!item || item.supersededBy) continue;
        if (item.status === "archived" || item.status === "contested") continue;
        const saved =
          [item.accepted, keptOn.get(stem) ?? ""].find((day) => day.length === 10) ?? item.learned;
        entries.push({
          name: item.name,
          scope: item.scope,
          projects: item.projects,
          saved,
          modified:
            saved.length === 10
              ? saved
              : Format.formatDay(yield* fileDay(path.join(dir, fileName), now)),
        });
      }
    }
    const log = yield* readLogTail(path.join(tareDir, "injections.jsonl"));
    const facts = {
      entries,
      proposals: pendingCards(all).map(({ scope, projects }) => ({ scope, projects })),
      reads: Coverage.readsFromLog({ ...log, nowMs: now }),
    };
    coverageMemo = { at: now, facts };
    return facts;
  });

  const coverage = Effect.fn("TareLibrary.coverage")(
    function* (aliases: ReadonlyMap<string, string>) {
      const facts = yield* coverageFacts;
      const nowMs = yield* Clock.currentTimeMillis;
      return { rows: Coverage.coverageRows({ ...facts, aliases, nowMs }) };
    },
    Effect.mapError(io("coverage")),
  );

  const readCapability = (file: string) =>
    fs.readFileString(file).pipe(
      Effect.map((text) => ({
        ...readCapabilityFront(text),
        drafted: text.includes("Drafted by tare"),
      })),
      Effect.option,
    );

  const skillDirs = (dir: string) =>
    fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => [] as string[]));

  const listSkills = Effect.gen(function* () {
    const found: Array<
      Omit<TareSkill, "offered" | "usedAfterOffer" | "invocations" | "lastUsed" | "needsFix">
    > = [];
    const add = Effect.fn("TareLibrary.addCapability")(function* (input: {
      readonly file: string;
      readonly fallbackName: string;
      readonly kind: "skill" | "agent";
      readonly origin: TareSkill["origin"];
      readonly plugin: string | null;
      readonly pluginKey: string | null;
      readonly state: TareSkill["state"];
    }) {
      const read = yield* readCapability(input.file);
      if (Option.isNone(read)) return;
      const name = read.value.name || input.fallbackName;
      found.push({
        id: `${input.kind}:${input.pluginKey ? `${input.pluginKey}:` : ""}${name}`,
        name: input.plugin ? `${input.plugin}:${name}` : name,
        kind: input.kind,
        origin: input.origin,
        plugin: input.plugin,
        state: input.state,
        description: read.value.description,
        path: input.file,
        draftedByTare: input.origin === "draft" || read.value.drafted,
      });
    });

    for (const dir of (yield* skillDirs(path.join(home, "skills"))).toSorted()) {
      const file = path.join(home, "skills", dir, "SKILL.md");
      // A plain file beside the skill folders has no `SKILL.md` under it; it is not a skill.
      if (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))) {
        yield* add({
          file,
          fallbackName: dir,
          kind: "skill",
          origin: "user",
          plugin: null,
          pluginKey: null,
          state: "live",
        });
      }
    }
    for (const entry of (yield* skillDirs(path.join(home, "agents"))).toSorted()) {
      if (!entry.endsWith(".md")) continue;
      yield* add({
        file: path.join(home, "agents", entry),
        fallbackName: entry.slice(0, -3),
        kind: "agent",
        origin: "user",
        plugin: null,
        pluginKey: null,
        state: "live",
      });
    }

    const settings = yield* readJsonObject(path.join(home, "settings.json"));
    const enabled = (settings.enabledPlugins ?? {}) as Record<string, unknown>;
    const installed = yield* readJsonObject(path.join(home, "plugins", "installed_plugins.json"));
    const plugins = (installed.plugins ?? {}) as Record<string, unknown>;
    for (const key of Object.keys(plugins).toSorted()) {
      const installs = plugins[key];
      const first = Array.isArray(installs) ? (installs[0] as Record<string, unknown>) : undefined;
      const installPath = str(first?.installPath);
      if (!installPath) continue;
      const plugin = key.split("@")[0] ?? key;
      const state = enabled[key] === false ? "shelved" : "live";
      const skillsRoot = path.join(installPath, "skills");
      const listed = yield* fs
        .readDirectory(skillsRoot, { recursive: true })
        .pipe(Effect.orElseSucceed(() => [] as string[]));
      for (const relative of listed.toSorted()) {
        if (path.basename(relative) !== "SKILL.md" || relative.includes("node_modules")) continue;
        yield* add({
          file: path.join(skillsRoot, relative),
          fallbackName: path.basename(path.dirname(path.join(skillsRoot, relative))),
          kind: "skill",
          origin: "plugin",
          plugin,
          pluginKey: key,
          state,
        });
      }
      for (const entry of (yield* skillDirs(path.join(installPath, "agents"))).toSorted()) {
        if (!entry.endsWith(".md")) continue;
        yield* add({
          file: path.join(installPath, "agents", entry),
          fallbackName: entry.slice(0, -3),
          kind: "agent",
          origin: "plugin",
          plugin,
          pluginKey: key,
          state,
        });
      }
    }

    const manifest = yield* readJsonObject(path.join(home, "vault", "manifest.json"));
    for (const [vaultKind, kind] of [
      ["skills", "skill"],
      ["agents", "agent"],
    ] as const) {
      const keys = (manifest[vaultKind] ?? {}) as Record<string, { restored?: unknown }>;
      for (const key of Object.keys(keys).toSorted()) {
        if (keys[key]?.restored === true) continue;
        yield* add({
          file:
            kind === "skill"
              ? path.join(home, "vault", "skills", key, "SKILL.md")
              : path.join(home, "vault", "agents", `${key}.md`),
          fallbackName: key,
          kind,
          origin: "user",
          plugin: null,
          pluginKey: null,
          state: "shelved",
        });
      }
    }

    const draftsDir = path.join(tareDir, "skill-drafts");
    for (const dir of (yield* skillDirs(draftsDir)).toSorted()) {
      yield* add({
        file: path.join(draftsDir, dir, "SKILL.md"),
        fallbackName: dir,
        kind: "skill",
        origin: "draft",
        plugin: null,
        pluginKey: null,
        state: "draft",
      });
    }

    const dbPath = yield* indexPath;
    const indexed = Option.isSome(dbPath)
      ? yield* Effect.try({
          try: () => readSkillUse(dbPath.value),
          catch: io("listSkills"),
        }).pipe(Effect.orElseSucceed(() => null))
      : null;
    const use: ReadonlyMap<string, SkillUse> = indexed ?? new Map<string, SkillUse>();
    const skills = found.map((skill): TareSkill => {
      const counts = use.get(skill.id);
      const offered = counts?.offered ?? 0;
      const usedAfterOffer = counts?.usedAfterOffer ?? 0;
      return {
        ...skill,
        offered,
        usedAfterOffer,
        invocations: counts?.invocations ?? 0,
        lastUsed: counts?.lastUsed ?? null,
        needsFix:
          skill.state === "live" && offered >= MIN_OFFERS && usedAfterOffer / offered < 1 / 3,
      };
    });
    return { skills, indexed: indexed !== null };
  }).pipe(Effect.mapError(io("listSkills")), Effect.withSpan("TareLibrary.listSkills"));

  /** `paths.db_path`: `tare.db`, or the older `harness.db` when it is the only one. */
  const indexPath = Effect.gen(function* () {
    const current = path.join(home, "tare.db");
    if (yield* fs.exists(current)) return Option.some(current);
    const old = path.join(home, "harness.db");
    return (yield* fs.exists(old)) ? Option.some(old) : Option.none<string>();
  });

  /**
   * The name of the folder a run's session was in. Claude Code's name for it under `projects`
   * cannot be turned back into a path, so the path is read from the transcript's first records;
   * the folder's own name stands in when the transcript no longer says.
   */
  const runProject = Effect.fn("TareLibrary.runProject")(
    function* (folder: string, session: string) {
      const opened = yield* fs.open(path.join(home, "projects", folder, `${session}.jsonl`), {
        flag: "r",
      });
      const bytes = yield* opened.readAlloc(RUN_HEAD_BYTES);
      const head = new TextDecoder().decode(Option.getOrElse(bytes, () => new Uint8Array()));
      for (const line of head.split("\n")) {
        const cwd = str(Format.parseJsonObject(line)?.cwd);
        // A session that changed directory records other paths too; only this folder's own counts.
        if (cwd && cwd.replace(/[^A-Za-z0-9]/g, "-") === folder) return path.basename(cwd);
      }
      return folder;
    },
    Effect.scoped,
    (effect, folder) => effect.pipe(Effect.orElseSucceed(() => folder)),
  );

  const skillRuns = Effect.fn("TareLibrary.skillRuns")(
    function* (id: string) {
      const dbPath = yield* indexPath;
      if (Option.isNone(dbPath)) return { runs: [] };
      const rows = yield* Effect.try({
        try: () => readSkillRuns(dbPath.value, id, SKILL_RUNS_SHOWN),
        catch: io("skillRuns"),
      });
      const names = new Map<string, string>();
      const runs: Array<TareSkillRuns["runs"][number]> = [];
      for (const row of rows) {
        const known = names.get(row.project);
        const project = known ?? (yield* runProject(row.project, row.session));
        names.set(row.project, project);
        runs.push({ at: row.ts || null, project });
      }
      return { runs };
    },
    Effect.mapError(io("skillRuns")),
  );

  function readJsonObject(file: string) {
    return readIfPresent(file).pipe(
      Effect.map((text) => (Option.isSome(text) ? (Format.parseJsonObject(text.value) ?? {}) : {})),
      Effect.orElseSucceed((): Record<string, unknown> => ({})),
    );
  }

  const mapIo =
    (operation: string) =>
    <A, R>(effect: Effect.Effect<A, TareLibraryError | PlatformError.PlatformError, R>) =>
      effect.pipe(
        Effect.mapError((error) => (isTareLibraryError(error) ? error : io(operation)(error))),
      );

  const confirm = Effect.fn("TareLibrary.confirm")(function* (name: string) {
    yield* setStatus("confirm", name, "active", "");
    yield* updatePins((pins) => {
      delete pins[name];
    }).pipe(Effect.ignore);
  }, mapIo("confirm"));

  const archive = Effect.fn("TareLibrary.archive")(function* (name: string, reason: string) {
    if (!reason.trim()) return yield* fail("archive", "invalid", "Say why it is archived.");
    yield* setStatus("archive", name, "archived", reason);
  }, mapIo("archive"));

  /** The file of the finding `name`; links run between findings only. */
  const findFinding = Effect.fn("TareLibrary.findFinding")(function* (
    operation: string,
    name: string,
  ) {
    const file = path.join(findingsDir, `${name}.md`);
    // What `Format.WIKILINK` can name: anything else could never be linked to.
    if (!/^[a-z0-9-]+$/.test(name)) {
      return yield* fail(operation, "invalid", "That is not the name of a finding.");
    }
    if (!(yield* fs.exists(file))) {
      return yield* fail(operation, "not-found", `No finding is called ${name}.`);
    }
    return file;
  });

  const link = Effect.fn("TareLibrary.link")(function* (input: {
    readonly from: string;
    readonly to: string;
  }) {
    if (input.from === input.to) {
      return yield* fail("link", "invalid", "A finding cannot link to itself.");
    }
    const file = yield* findFinding("link", input.from);
    yield* findFinding("link", input.to);
    const text = yield* fs.readFileString(file);
    const next = Links.withLink(text, input.to);
    if (next === text) {
      // Already linked is done; anything else is a file with no frontmatter to write under.
      if (Format.parseFinding(input.from, text)?.links.includes(input.to)) return;
      return yield* fail("link", "invalid", `${input.from} could not be read as a finding.`);
    }
    yield* fs.writeFileString(file, next);
    yield* noteLinkDecision(input.from, input.to, "accepted", "");
  }, mapIo("link"));

  const unlink = Effect.fn("TareLibrary.unlink")(function* (input: {
    readonly from: string;
    readonly to: string;
  }) {
    const file = yield* findFinding("unlink", input.from);
    const text = yield* fs.readFileString(file);
    const next = Links.withoutLink(text, input.to);
    const still = Format.parseFinding(input.from, next)?.links.includes(input.to) === true;
    if (next === text && !still) {
      return yield* fail("unlink", "not-found", `${input.from} does not link to ${input.to}.`);
    }
    if (still) {
      return yield* fail(
        "unlink",
        "conflict",
        `The link to ${input.to} is written into a sentence of ${input.from}. Edit the file to remove it.`,
      );
    }
    yield* fs.writeFileString(file, next);
    yield* noteLinkDecision(input.from, input.to, "rejected", "removed by the developer");
  }, mapIo("unlink"));

  const keep = Effect.fn("TareLibrary.keep")(function* (id: string) {
    const link = yield* findLinkSuggestion(id);
    if (link) return yield* decideLink(link, "accepted", "");
    const { proposal, all } = yield* getProposal("keep", id);
    yield* accept("keep", proposal, all);
  }, mapIo("keep"));

  const keepRepeated = Effect.gen(function* () {
    const all = yield* allProposals;
    const kept: string[] = [];
    const seenEnough = pendingCards(all).filter(
      (card) => card.sources.length >= AutoKeep.MEMORY_SIGHTINGS,
    );
    if (seenEnough.length === 0) return kept;
    // No journal dates an archiving, and the Python's files have no key for it: the file's own
    // last write does, since archiving is the last thing written to an archived entry.
    const now = yield* Clock.currentTimeMillis;
    const archivedLately = (yield* savedEntries)
      .filter(
        ({ item, modifiedMs }) =>
          item.status === "archived" && now - modifiedMs < Tidy.READD_GUARD_MS,
      )
      .map(({ stem, item }) => ({ name: stem, text: item.summary }));
    for (const card of seenEnough) {
      if (AutoKeep.heldBack(card, archivedLately) !== null) continue;
      const done = yield* accept("keepRepeated", card, all, undefined, true).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (done) kept.push(card.id);
    }
    return kept;
  }).pipe(mapIo("keepRepeated"), Effect.withSpan("TareLibrary.keepRepeated"));

  const tidy = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    // The last decision that kept each entry unasked. A tidy-up appends it again with
    // `tidied_at`, so a file this pass wrote is still known to be untouched by the developer.
    const autoKept = new Map<string, Record<string, unknown>>();
    for (const d of readJsonLines(
      Option.getOrElse(yield* readIfPresent(decisionsPath), () => ""),
    )) {
      const stem = path.basename(str(d.written), ".md");
      if (d.status !== "accepted" || !stem || typeof d.id !== "string") continue;
      if (d.auto === true && typeof d.at === "number") autoKept.set(stem, d);
      // Kept again by hand under the same name: the developer's from then on.
      else autoKept.delete(stem);
    }
    const seconds = (value: unknown) => (typeof value === "number" ? value * 1000 : 0);
    const injected = yield* injectionCounts(now);
    const saved = yield* savedEntries;
    const files = new Map(saved.map((entry) => [`${entry.item.kind}:${entry.stem}`, entry]));
    const merges = Tidy.planMerges(
      saved
        .filter(({ item }) => item.status === "active" && !item.supersededBy)
        // `archive` finds an entry by name, a finding first: a preference sharing one is not reachable.
        .filter(({ item, stem }) => item.kind === "finding" || !files.has(`finding:${stem}`))
        .map(({ stem, item, modifiedMs }) => {
          const decision = autoKept.get(stem);
          const keptMs = seconds(decision?.at);
          return {
            name: stem,
            kind: item.kind,
            trait: item.kind === "preference" ? item.trait : null,
            scope: item.scope,
            projects: item.projects,
            tools: item.tools,
            text: item.summary,
            uses: injected.get(item.name)?.total ?? 0,
            savedAtMs: keptMs || modifiedMs,
            own:
              decision !== undefined &&
              !item.lastConfirmed &&
              Tidy.untouchedSince(modifiedMs, Math.max(keptMs, seconds(decision.tidied_at))),
          };
        }),
    );
    const done: Tidy.TidyMerge[] = [];
    const note = (stem: string, extra: Record<string, unknown>) => {
      const decision = autoKept.get(stem);
      if (!decision) return Effect.void;
      return appendDecision({
        ...decision,
        at: new Format.PyFloat(Number(decision.at)),
        tidied_at: new Format.PyFloat(now / 1000),
        ...extra,
      });
    };
    for (const merge of merges) {
      const keep = files.get(`${merge.keep.kind}:${merge.keep.name}`);
      const drop = files.get(`${merge.drop.kind}:${merge.drop.name}`);
      if (!keep || !drop) continue;
      const reason = `Tidied up: it says the same as ${merge.keep.name}, which is kept.`;
      const merged = yield* Effect.gen(function* () {
        if (merge.keep.own) {
          const before = yield* fs.readFileString(keep.file);
          let after = before;
          if (drop.item.kind === "finding") {
            after = Tidy.withEvidence(after, Format.evidenceInBody(drop.item.body) ?? "");
            for (const link of drop.item.links) {
              if (link !== merge.keep.name && link !== merge.drop.name) {
                after = Links.withLink(after, link);
              }
            }
          } else if (keep.item.kind === "preference") {
            const terms = Format.cleanTerms([...keep.item.appliesWhen, ...drop.item.appliesWhen]);
            if (terms.length > keep.item.appliesWhen.length) {
              after = Format.replaceAppliesWhen(after, terms);
            }
          }
          if (after !== before) {
            yield* fs.writeFileString(keep.file, after);
            yield* note(merge.keep.name, {});
          }
        }
        yield* archive(merge.drop.name, reason);
        yield* note(merge.drop.name, { reason, merged_with: merge.keep.name });
      }).pipe(
        Effect.as(true),
        // One pair that cannot be written does not stop the rest; it is found again tomorrow.
        Effect.orElseSucceed(() => false),
      );
      if (merged) done.push(merge);
    }
    return done;
  }).pipe(mapIo("tidy"), Effect.withSpan("TareLibrary.tidy"));

  const keepRevised = Effect.fn("TareLibrary.keepRevised")(function* (
    id: string,
    text: string,
    notes: string,
  ) {
    const revised = Format.collapse(text);
    if (!revised) return yield* fail("keepRevised", "invalid", "Give the text to keep.");
    const { proposal, all } = yield* getProposal("keepRevised", id);
    if (proposal.status !== "pending") {
      return yield* fail("keepRevised", "decided", `That proposal was already ${proposal.status}.`);
    }
    const original = proposal.text;
    yield* accept("keepRevised", { ...proposal, text: revised }, all, {
      text: revised,
      notes: Format.collapse(notes),
      original,
    });
  }, mapIo("keepRevised"));

  const reject = Effect.fn("TareLibrary.reject")(function* (id: string, reason: string) {
    const link = yield* findLinkSuggestion(id);
    if (link) return yield* decideLink(link, "rejected", Format.collapse(reason));
    const { proposal, all } = yield* getProposal("reject", id);
    if (proposal.status !== "pending") {
      return yield* fail("reject", "decided", `That proposal was already ${proposal.status}.`);
    }
    if (proposal.merged_into) {
      return yield* fail(
        "reject",
        "decided",
        `That proposal is part of ${proposal.merged_into.slice(0, 8)}; decide that one.`,
      );
    }
    const why = Format.collapse(reason);
    if (!why) return yield* fail("reject", "invalid", "Say why, so it is not proposed again.");
    const at = new Format.PyFloat((yield* Clock.currentTimeMillis) / 1000);
    yield* appendDecision({ id: proposal.id, status: "rejected", at, reason: why });
    for (const q of all) {
      if (q.status === "pending" && q.merged_into === proposal.id) {
        yield* appendDecision({ id: q.id, status: "rejected", at, reason: why });
      }
    }
  }, mapIo("reject"));

  const autonomyPath = path.join(home, "swarm", "autonomy.json");
  const readAutonomyState = readIfPresent(autonomyPath).pipe(
    Effect.map((text) => Autonomy.parseAutonomyState(Option.getOrNull(text))),
  );

  const readAutonomy = Effect.fn("TareLibrary.readAutonomy")(function* (input: {
    readonly sessionId: string | null;
    readonly scope: string | null;
  }) {
    const state = yield* readAutonomyState;
    const settings = yield* readIfPresent(path.join(home, "settings.json"));
    return {
      installed: Autonomy.settingsRegisterAutonomyHook(Option.getOrNull(settings)),
      dial: Autonomy.scopedDialLevel(state, input.scope).level,
      thread: input.sessionId === null ? null : Autonomy.sessionAutonomy(state, input.sessionId),
    };
  }, mapIo("readAutonomy"));

  // The Python holds `autonomy.lock` (flock) around its read and write; Node has no flock, so this
  // reads as late as it can and replaces the file whole, as `_write_state` does.
  const setAutonomyDial = Effect.fn("TareLibrary.setAutonomyDial")(function* (input: {
    readonly level: TareAutonomyLevel;
    readonly join: ReadonlyArray<string>;
    readonly scope: string | null;
    readonly lower?: ReadonlyArray<string>;
  }) {
    const nowSeconds = (yield* Clock.currentTimeMillis) / 1000;
    yield* fs.makeDirectory(path.dirname(autonomyPath), { recursive: true });
    const next = Autonomy.withOwnLevelsLowered(
      Autonomy.withDialLevel(yield* readAutonomyState, { ...input, nowSeconds }),
      input.lower ?? [],
      input.level,
    );
    const scratch = `${autonomyPath}.tare3.tmp`;
    yield* fs.writeFileString(scratch, Autonomy.renderAutonomyState(next));
    yield* fs.rename(scratch, autonomyPath);
  }, mapIo("setAutonomyDial"));

  return {
    library: TareLibrary.of({
      readAutonomy,
      setAutonomyDial,
      listMemory,
      listProposals,
      listSkills,
      skillRuns,
      coverage,
      confirm,
      archive,
      link,
      unlink,
      keep,
      keepRepeated,
      tidy,
      keepRevised,
      reject,
    }),
    store: {
      home,
      brainDir,
      findingsDir,
      prefsDir,
      journalPath,
      tareDir,
      today,
      allProposals,
      pendingCards,
      findEntry,
      readPins,
      updatePins,
      remember,
    },
  };
});

/** The brain's files as `TareLibrary` reads and writes them, for the services built beside it. */
export class TareLibraryStore extends Context.Service<
  TareLibraryStore,
  Effect.Success<ReturnType<typeof makeStore>>["store"]
>()("@t3tools/tare-library/TareLibrary/TareLibraryStore") {}

export const make = (options: TareLibraryOptions) =>
  makeStore(options).pipe(Effect.map(({ library }) => library));

export const layer = (options: TareLibraryOptions) =>
  Layer.effectContext(
    makeStore(options).pipe(
      Effect.map(({ library, store }) =>
        Context.make(TareLibrary, library).pipe(Context.add(TareLibraryStore, store)),
      ),
    ),
  );
