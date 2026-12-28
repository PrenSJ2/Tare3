/**
 * What tare's memory does beyond listing and deciding (`TareLibrary`): raising a proposal, saving
 * and forgetting a preference, noticing an entry whose files moved, search, and the cross-store
 * lint. It writes the Python tare's own files, so either can run beside the other.
 */
import type {
  TareMemoryActivity,
  TareProposal,
  TareProposalKind,
} from "@t3tools/contracts/tareLibrary";
import {
  isTareLibraryError,
  TareLibraryError,
  tareProposalNeedsYou,
} from "@t3tools/contracts/tareLibrary";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as Activity from "./activity.ts";
import * as Format from "./format.ts";
import * as Memlint from "./memlint.ts";
import * as MemoryCache from "./memoryCache.ts";
import * as Recall from "./recall.ts";
import * as RepoMemory from "./repoMemory.ts";
import * as Receipts from "./receipts.ts";
import * as TareLibrary from "./TareLibrary.ts";

/** Word overlap at which two claims say the same thing (`proposals.SAME`). */
const SAME = 0.6;
const EXCERPT_CAP = 600;
const RECALL_LIMIT = 5;
/** The most findings a search a person types is answered with. */
export const SEARCH_LIMIT = 20;

export interface ProposeInput {
  readonly kind: TareProposalKind;
  /** The claim or the choice; for `supersede`, the name of the entry that replaces `target`. */
  readonly text: string;
  readonly when?: ReadonlyArray<string>;
  readonly scope?: string;
  readonly projects?: ReadonlyArray<string>;
  readonly tools?: ReadonlyArray<string>;
  readonly tags?: ReadonlyArray<string>;
  readonly why?: string;
  readonly how?: string;
  /** The entry a `supersede` replaces or a `contest` disputes. */
  readonly target?: string;
  /** The conversation it came from. */
  readonly source?: string;
  /** Every conversation that showed it, when one filing stands for several. */
  readonly sources?: ReadonlyArray<string>;
  /** The evidence, verbatim and short. */
  readonly excerpt?: string;
  readonly by?: "session" | "orchestrator" | "learner" | "person";
  /** The repository the claim is about: its commit and the files it names are recorded. */
  readonly root?: string | null;
  /**
   * Makes it a trait of the developer: a universal preference that is always on, so it needs no
   * `when`. `excerpt` then holds its quotes, one per line (`tareTraitExcerpt`).
   */
  readonly trait?: Format.TraitKind;
}

export interface RememberInput {
  readonly text: string;
  readonly when: ReadonlyArray<string>;
  readonly scope?: string;
  readonly tools?: ReadonlyArray<string>;
  readonly projects?: ReadonlyArray<string>;
  readonly name?: string;
  readonly source?: string;
}

export interface MemoryEntryRef {
  readonly name: string;
  readonly kind: "finding" | "preference";
  readonly scope: Format.Scope;
  readonly projects: ReadonlyArray<string>;
}

export class TareMemory extends Context.Service<
  TareMemory,
  {
    /**
     * Record what a session would like remembered (`proposals.propose`). Nothing is injected or
     * recalled until it is kept: by the developer, or by `TareLibrary.keepRepeated` once enough
     * conversations have raised it. A repeat is recorded on the card it repeats, never refused,
     * and the answer counts the conversations that card has now been raised in.
     */
    readonly propose: (input: ProposeInput) => Effect.Effect<TareProposal, TareLibraryError>;
    /** Save a preference directly, in the developer's words (`prefs.remember`). */
    readonly remember: (input: RememberInput) => Effect.Effect<string, TareLibraryError>;
    /** Delete a saved preference by name (`prefs.forget`). Findings are archived, not deleted. */
    readonly forget: (name: string) => Effect.Effect<string, TareLibraryError>;
    /**
     * Entries saved for `project` (the repository's own name when not given) whose files have
     * changed at HEAD since they were saved. An entry never seen before is pinned now.
     */
    readonly stale: (input: {
      readonly root: string;
      readonly project?: string;
      /** Leave out entries another has replaced: they are never put in front of a prompt. */
      readonly live?: boolean;
    }) => Effect.Effect<
      ReadonlyArray<MemoryEntryRef & { readonly changed: ReadonlyArray<string> }>
    >;
    /** Live entries due to be looked at again, longest overdue first. */
    readonly reviewDue: Effect.Effect<
      ReadonlyArray<MemoryEntryRef & { readonly reviewBy: string }>
    >;
    /**
     * What memory needs from the developer (`attention.counts`); `stale` needs `cwd`. A proposal
     * still short of its sightings is not counted (`tareProposalNeedsYou`).
     */
    readonly attention: (cwd: string | null) => Effect.Effect<{
      readonly proposals: number;
      readonly stale: number;
      readonly due: number;
    }>;
    /** Findings matching `query`, most relevant first; another project's are ranked down. */
    readonly recall: (
      query: string,
      options?: {
        readonly project?: string | null;
        readonly limit?: number;
        /** How many of the best matches to pass over, for the page after them. */
        readonly offset?: number;
      },
    ) => Effect.Effect<ReadonlyArray<Recall.Recalled>>;
    readonly lint: Effect.Effect<Memlint.LintReport>;
    /** File each repeated rule as a universal preference to keep or reject; the ids filed. */
    readonly proposePromotions: (
      report: Memlint.LintReport,
    ) => Effect.Effect<ReadonlyArray<string>, TareLibraryError>;
    /** Run the lint and file the repeats named by `keys` (see `Memlint.reportView`), or all. */
    readonly promote: (
      keys: ReadonlyArray<string> | null,
    ) => Effect.Effect<ReadonlyArray<string>, TareLibraryError>;
    /** Every finding and preference, parsed, re-read only when a file changed. */
    readonly entries: Effect.Effect<{
      readonly findings: ReadonlyArray<MemoryCache.Loaded<Format.Finding>>;
      readonly preferences: ReadonlyArray<MemoryCache.Loaded<Format.Preference>>;
    }>;
    /** Entries read by a conversation or written within the last day, with when (`activity.ts`). */
    readonly activity: Effect.Effect<TareMemoryActivity>;
    /**
     * Keep each repository's `.tare/memory` in step with the brain: its own findings written
     * there, and a file the brain never held taken in. `workspaces` are project folders; the
     * answer names the folder each entry is also kept in. Not for a prompt's path: it reads
     * every repository's folder.
     */
    readonly syncRepos: (
      workspaces: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, string>>;
    /** What the last `syncRepos` answered, without looking again. */
    readonly keptInRepos: Effect.Effect<ReadonlyMap<string, string>>;
    readonly repoRoot: (cwd: string | null) => Effect.Effect<string | null>;
    /** The project a repository's entries are saved under: its main repository's folder name. */
    readonly projectName: (root: string) => Effect.Effect<string>;
    /** The doubt to put in front of an entry whose files, or a linked entry's, have moved. */
    readonly staleNote: (input: {
      readonly name: string;
      readonly body: string;
      readonly links: ReadonlyArray<string>;
      readonly root: string | null;
      readonly bodies?: ReadonlyMap<string, string>;
    }) => Effect.Effect<string>;
  }
>()("@t3tools/tare-library/TareMemory") {}

const invalid = (operation: string, detail: string) =>
  new TareLibraryError({ operation, reason: "invalid", detail });

const io = (operation: string) => (cause: unknown) =>
  isTareLibraryError(cause)
    ? cause
    : new TareLibraryError({
        operation,
        reason: "io",
        detail: "tare's files could not be read or written.",
        cause,
      });

const clean = (values: ReadonlyArray<string> | undefined) =>
  (values ?? []).map(Format.strip).filter(Boolean);

const firstLine = (body: string) => Memlint.splitLines(body).find(Format.strip) ?? "";

const similar = (a: string, b: string) => Memlint.overlap(Memlint.words(a), Memlint.words(b));

export const make = Effect.fn("TareMemory.make")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const store = yield* TareLibrary.TareLibraryStore;
  const cache = yield* MemoryCache.make(store);
  const receipts = yield* Receipts.make(store);
  const memlint = yield* Memlint.make(store.home);
  const random = yield* SecureRandom.SecureRandom;
  const repos = yield* RepoMemory.make({
    tareDir: store.tareDir,
    findingsDir: store.findingsDir,
    load: cache.load,
    mainRoot: receipts.mainRoot,
  });
  let indexed: string | null = null;

  const proposals = store.allProposals.pipe(
    Effect.orElseSucceed((): ReadonlyArray<TareLibrary.Proposal> => []),
  );

  const refOf = (
    kind: "finding" | "preference",
    loaded: MemoryCache.Loaded<Format.Finding | Format.Preference>,
  ): MemoryEntryRef => ({
    name: loaded.item.name,
    kind,
    scope: loaded.item.scope,
    projects: loaded.item.projects,
  });

  const isTraitProposal = (proposal: TareLibrary.Proposal) =>
    Format.traitOfTags(proposal.tags) !== null;

  const everyEntry = cache.load.pipe(
    Effect.map(({ findings, preferences }) => [
      ...findings.map((loaded) => ({ loaded, ref: refOf("finding", loaded) })),
      ...preferences.map((loaded) => ({ loaded, ref: refOf("preference", loaded) })),
    ]),
  );

  /**
   * `proposals.duplicate_of`: the live finding or preference, or the waiting card, that already
   * says this. Archived entries still count; superseded ones do not. A trait is one only of
   * another trait, and no waiting trait card is one of anything else: a repeat rides on the card
   * it repeats, and a trait kept as a finding (or the reverse) is lost.
   */
  const duplicateOf = Effect.fn("TareMemory.duplicateOf")(function* (
    text: string,
    cards: ReadonlyArray<TareLibrary.Proposal>,
    trait: boolean,
  ) {
    let best = 0;
    let name = "";
    const consider = (other: string, label: string) => {
      const score = similar(text, other);
      if (score > best) {
        best = score;
        name = label;
      }
    };
    for (const { loaded } of yield* everyEntry) {
      const isTrait = "trait" in loaded.item && loaded.item.trait !== null;
      if (trait && !isTrait) continue;
      if (!loaded.item.supersededBy) consider(firstLine(loaded.item.body), loaded.item.name);
    }
    for (const card of cards) {
      if (isTraitProposal(card) === trait) consider(card.text, `proposal ${card.id.slice(0, 8)}`);
    }
    return best >= SAME ? name : "";
  });

  const propose = Effect.fn("TareMemory.propose")(
    function* (input: ProposeInput) {
      const { kind } = input;
      const text = Format.collapse(input.text);
      const { trait } = input;
      const scope = input.scope ?? (trait ? "universal" : "project");
      const when = clean(input.when);
      const projects = clean(input.projects);
      const target = Format.strip(input.target ?? "");
      const about = kind === "supersede" || kind === "contest";
      if (!text) return yield* invalid("propose", "Say what should be remembered.");
      if (!(Format.SCOPES as ReadonlyArray<string>).includes(scope)) {
        return yield* invalid("propose", "Scope must be universal, tool or project.");
      }
      if (trait && (kind !== "preference" || scope !== "universal")) {
        return yield* invalid("propose", "A trait is a universal preference.");
      }
      if (kind === "preference" && when.length === 0 && !trait) {
        return yield* invalid("propose", "A preference needs a term saying when it applies.");
      }
      if (about && !input.target) {
        return yield* invalid("propose", "Say which finding or preference this is about.");
      }
      // A contest of an entry that is not there fails now, not when the developer reviews it.
      if (kind === "contest") yield* store.findEntry("propose", input.target ?? "");
      if (!about && scope === "project" && (input.projects ?? []).length === 0) {
        return yield* invalid("propose", "A project-scoped proposal has to name its project.");
      }

      const root = input.root ?? null;
      const claim = [text, input.why ?? "", input.how ?? ""].filter(Boolean).join(" ");
      const excerpt = input.excerpt ?? "";
      // A trait's quotes are one to a line, so its lines are kept.
      const stored = trait
        ? excerpt.split("\n").map(Format.collapse).filter(Boolean).join("\n")
        : Format.collapse(excerpt);
      const tags = [
        ...Format.withoutTraitTags(clean(input.tags)),
        ...(trait ? [Format.traitTag(trait)] : []),
      ];
      const files =
        root === null
          ? {}
          : yield* receipts.blobs(root, yield* receipts.mentionedFiles(claim, root));
      const all = yield* store.allProposals;
      const cards = store.pendingCards(all);
      const isTrait = trait !== undefined;
      let duplicate = about ? "" : yield* duplicateOf(text, cards, isTrait);
      if (kind !== "contest" && !duplicate) {
        const before = all.find(
          (p) =>
            p.status === "rejected" &&
            isTraitProposal(p) === isTrait &&
            similar(text, p.text) >= SAME,
        );
        if (before) duplicate = `rejected ${before.id.slice(0, 8)}: ${before.reason}`;
      }
      // One card per subject: a repeat, or a second dispute of the same entry, rides on the first.
      const card = about
        ? cards.find((q) => q.kind === kind && q.target === target)
        : duplicate.startsWith("proposal ")
          ? cards.find((q) => q.id.startsWith(duplicate.split(/\s+/)[1] ?? "\u0000"))
          : undefined;
      const source = Format.strip(input.source ?? "");
      const seen = [...new Set(clean(input.sources))].filter((other) => other !== source);
      const id = (yield* random.uuidV4()).replaceAll("-", "");
      const raisedIn = [source, ...seen].filter(Boolean);
      const proposal: TareLibrary.Proposal = {
        id,
        seen,
        sources: [
          ...new Set([...(card?.sources ?? []), ...(raisedIn.length > 0 ? raisedIn : [`#${id}`])]),
        ],
        kind,
        text,
        at: (yield* Clock.currentTimeMillis) / 1000,
        when,
        scope,
        projects,
        tools: clean(input.tools),
        tags,
        why: Format.collapse(input.why ?? ""),
        how: Format.collapse(input.how ?? ""),
        target,
        source,
        excerpt: Receipts.cut(stored, EXCERPT_CAP),
        by: input.by ?? "session",
        duplicate_of: duplicate,
        status: "pending",
        reason: "",
        written: "",
        unsupported:
          kind === "supersede" ? [] : yield* receipts.unsupportedIn(claim, excerpt, root),
        // The Python cuts the raw excerpt and then collapses it, so past 600 characters this is not
        // the hash of the excerpt it stores. Kept: its `evidence_sha` must match for the same text.
        evidence_sha: yield* receipts.evidenceHash(Receipts.cut(excerpt, EXCERPT_CAP)),
        commit: root === null ? "" : yield* receipts.head(root),
        files,
        merged_into: card?.id ?? "",
        also: [],
      };
      yield* fs.makeDirectory(store.brainDir, { recursive: true });
      // Node has no flock; one O_APPEND write of the whole line is what keeps writers apart.
      yield* fs.writeFileString(
        store.journalPath,
        `${Format.pythonJson({
          id: proposal.id,
          kind,
          text,
          at: new Format.PyFloat(proposal.at),
          when,
          scope,
          projects,
          tools: proposal.tools,
          tags: proposal.tags,
          why: proposal.why,
          how: proposal.how,
          target,
          source: proposal.source,
          excerpt: proposal.excerpt,
          by: proposal.by,
          duplicate_of: duplicate,
          unsupported: proposal.unsupported,
          evidence_sha: proposal.evidence_sha,
          commit: proposal.commit,
          files,
          merged_into: proposal.merged_into,
          also: [],
          original: "",
          notes: "",
          // Not a field the Python has: it reads the ones it knows and passes over the rest.
          ...(seen.length > 0 ? { seen } : {}),
        })}\n`,
        { flag: "a" },
      );
      return TareLibrary.toProposalView(proposal);
    },
    Effect.mapError(io("propose")),
  );

  const remember = Effect.fn("TareMemory.remember")(
    function* (input: RememberInput) {
      return yield* store.remember("remember", {
        text: input.text,
        when: input.when,
        scope: input.scope ?? "universal",
        tools: input.tools ?? [],
        projects: input.projects ?? [],
        source: input.source ?? "",
        ...(input.name ? { name: input.name } : {}),
      });
    },
    Effect.mapError(io("remember")),
  );

  const forget = Effect.fn("TareMemory.forget")(
    function* (name: string) {
      const wanted = Format.strip(name).replace(/\.md$/, "");
      // Matched against what is on disk, never built into a path, so nothing else can be named.
      const hit = (yield* cache.load).preferences.find(
        (loaded) => loaded.item.name === wanted || loaded.stem === wanted,
      );
      if (!hit) {
        return yield* new TareLibraryError({
          operation: "forget",
          reason: "not-found",
          detail: `No saved preference is named ${wanted}.`,
        });
      }
      yield* fs.remove(hit.path);
      return hit.path;
    },
    Effect.mapError(io("forget")),
  );

  const changedFor = Effect.fn("TareMemory.changedFor")(function* (
    root: string,
    project: string,
    liveOnly: boolean,
  ) {
    const out: Array<MemoryEntryRef & { readonly changed: ReadonlyArray<string> }> = [];
    for (const { loaded, ref } of yield* everyEntry) {
      const { item } = loaded;
      if (item.status === "archived" || (liveOnly && item.supersededBy)) continue;
      if (item.scope !== "project" || !item.projects.includes(project)) continue;
      const changed = yield* receipts.changed(item.name, item.body, root);
      if (changed.length > 0) out.push({ ...ref, changed });
    }
    return out;
  });

  const stale = Effect.fn("TareMemory.stale")(function* (input: {
    readonly root: string;
    readonly project?: string;
    readonly live?: boolean;
  }) {
    const project = input.project ?? (yield* receipts.projectName(input.root));
    return yield* changedFor(input.root, project, input.live ?? false);
  });

  const reviewDue = Effect.gen(function* () {
    const today = Format.formatDay(yield* store.today);
    return (yield* everyEntry)
      .filter(({ loaded }) => loaded.item.status !== "archived" && !loaded.item.supersededBy)
      .map(({ loaded, ref }) => ({
        ...ref,
        reviewBy: Format.reviewDate(loaded.item, Format.localDay(loaded.mtimeMs)),
      }))
      .filter((entry) => entry.reviewBy <= today)
      .toSorted((a, b) => (a.reviewBy < b.reviewBy ? -1 : a.reviewBy > b.reviewBy ? 1 : 0));
  }).pipe(Effect.withSpan("TareMemory.reviewDue"));

  const attention = Effect.fn("TareMemory.attention")(function* (cwd: string | null) {
    const root = yield* receipts.repoRoot(cwd);
    return {
      proposals: store
        .pendingCards(yield* proposals)
        .map(TareLibrary.toProposalView)
        .filter(tareProposalNeedsYou).length,
      stale:
        root === null
          ? 0
          : (yield* changedFor(root, yield* receipts.projectName(root), true)).length,
      due: (yield* reviewDue).length,
    };
  });

  const recall = Effect.fn("TareMemory.recall")(
    function* (
      query: string,
      options: {
        readonly project?: string | null;
        readonly limit?: number;
        readonly offset?: number;
      } = {},
    ) {
      const offset = options.offset ?? 0;
      const { findings } = yield* cache.load;
      const current = path.join(store.home, "tare.db");
      const old = path.join(store.home, "harness.db");
      const dbPath = !(yield* fs.exists(current)) && (yield* fs.exists(old)) ? old : current;
      const built = `${dbPath}\u0001${Recall.signature(findings)}`;
      // A missing table or a busy index is "nothing found", and the next search rebuilds it.
      return yield* Effect.try({
        try: () => {
          if (indexed !== built) {
            Recall.reindex(dbPath, findings);
            indexed = built;
          }
          return Recall.recall(dbPath, query, {
            project: options.project ?? null,
            limit: offset + (options.limit ?? RECALL_LIMIT),
          }).slice(offset);
        },
        catch: (cause) => {
          indexed = null;
          return io("recall")(cause);
        },
      });
    },
    Effect.orElseSucceed((): ReadonlyArray<Recall.Recalled> => []),
  );

  const lint = cache.load.pipe(
    Effect.flatMap(memlint.collect),
    Effect.flatMap(Memlint.lint),
    Effect.withSpan("TareMemory.lint"),
  );

  const proposePromotions = Effect.fn("TareMemory.proposePromotions")(
    function* (report: Memlint.LintReport) {
      const filed: string[] = [];
      for (const group of report.repeats) {
        const promotion = Memlint.promotion(group);
        const cards = store.pendingCards(yield* store.allProposals);
        // Already saved, or already waiting for a decision.
        if (yield* duplicateOf(promotion.text, cards, false)) continue;
        const proposed = yield* propose({
          kind: "preference",
          scope: "universal",
          source: "tare lint-memory",
          by: "learner",
          ...promotion,
        }).pipe(
          Effect.catchIf(
            (error) => error.reason === "invalid",
            () => Effect.succeed(null),
          ),
        );
        if (proposed) filed.push(proposed.id);
      }
      return filed;
    },
    Effect.mapError(io("proposePromotions")),
  );

  const promote = Effect.fn("TareMemory.promote")(function* (keys: ReadonlyArray<string> | null) {
    const report = yield* lint;
    return yield* proposePromotions(keys === null ? report : Memlint.repeatsNamed(report, keys));
  });

  const activity = Effect.gen(function* () {
    const { findings, preferences } = yield* cache.load;
    return yield* Activity.read({
      journal: path.join(store.tareDir, "injections.jsonl"),
      nowMs: yield* Clock.currentTimeMillis,
      entries: [...findings, ...preferences].map(({ stem, mtimeMs, item }) => ({
        stem,
        mtimeMs,
        name: item.name,
        retired: item.status === "archived" || item.supersededBy !== null,
      })),
    });
  }).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.withSpan("TareMemory.activity"));

  return TareMemory.of({
    propose,
    remember,
    forget,
    stale,
    reviewDue,
    attention,
    recall,
    lint,
    proposePromotions,
    promote,
    entries: cache.load,
    activity,
    syncRepos: repos.sync,
    keptInRepos: repos.kept,
    repoRoot: receipts.repoRoot,
    projectName: receipts.projectName,
    staleNote: receipts.staleNote,
  });
});

/** The name the memory list gives the entry saved at `file`. */
export const entryName = (file: string) => file.replace(/^.*[\\/]/, "").replace(/\.md$/, "");

export const layer = Layer.effect(TareMemory, make());
