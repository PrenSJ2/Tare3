import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  TARE_TRAIT_ORDER,
  tareTraitQuotes,
  type TareYouProfile,
  type TareYouProject,
  type TareYouStatus,
} from "@t3tools/contracts/tare/you";
import {
  type TareMemoryEntry,
  type TareMemoryList,
  type TareProposal,
  type TareTraitKind,
} from "@t3tools/contracts/tareLibrary";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural, type M } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";
import { formatTareLearningTime, tareLearningPassSignal } from "./tareLearning.ts";
import { formatTareLibraryDay } from "./tareLibrary.ts";

type Target = { readonly environmentId: EnvironmentId };
type Refresher = { readonly refresh: (atom: Atom.Atom<unknown>) => void };
type MemoryAtom = (
  target: Target & { readonly input: {} },
) => Atom.Atom<AsyncResult.AsyncResult<TareMemoryList, unknown>>;

/** What of the memory list the profile is composed from. */
const profileInputs = (list: TareMemoryList) =>
  list.entries
    .filter((entry) => entry.trait !== undefined)
    .map((entry) =>
      [entry.name, entry.trait, entry.status, entry.supersededBy ?? "", entry.summary].join(
        "\u0000",
      ),
    )
    .join("\u0001");

/** Counts the times the kept traits changed between two readings of the memory list. */
function traitsChangedSignal(memory: ReturnType<MemoryAtom>): Atom.Atom<number> {
  let seen: string | null = null;
  let changes = 0;
  return Atom.make((get) => {
    const list = AsyncResult.getOrElse(get(memory), () => null);
    if (list === null) return changes;
    const inputs = profileInputs(list);
    if (seen !== null && seen !== inputs) changes += 1;
    seen = inputs;
    return changes;
  });
}

export function createTareYouEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: {
    /** The Library's memory list: traits and their proposals are in it, and a pass adds to it. */
    readonly memoryAtom: MemoryAtom;
  },
) {
  const memory = (environmentId: EnvironmentId) => options.memoryAtom({ environmentId, input: {} });
  const profile = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-you:profile",
    tag: WS_METHODS.tareYouProfile,
    staleTimeMs: 30_000,
    idleTtlMs: 5 * 60_000,
    // Keeping, editing or archiving a trait changes what the profile says.
    refreshTrigger: (target) => traitsChangedSignal(memory(target.environmentId)),
  });
  const wasRunning = new Map<EnvironmentId, boolean>();
  const status = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-you:status",
    tag: WS_METHODS.tareYouStatus,
    staleTimeMs: 15_000,
    idleTtlMs: 5 * 60_000,
    refreshTrigger: (_target, query) => tareLearningPassSignal(query),
    // A pass ends in silence; what it proposed is in the memory list.
    onAnswer: (target, value, registry) =>
      Effect.sync(() => {
        const ended = wasRunning.get(target.environmentId) === true && !value.running;
        wasRunning.set(target.environmentId, value.running);
        if (ended) registry.refresh(memory(target.environmentId));
      }),
  });
  const statusAtom = (environmentId: EnvironmentId) => status({ environmentId, input: {} });
  return {
    profile: (environmentId: EnvironmentId) => profile({ environmentId, input: {} }),
    status: statusAtom,
    /** Everything the You page shows, for a page that asks to look again. */
    reread: (environmentId: EnvironmentId, registry: Refresher) => {
      registry.refresh(memory(environmentId));
      registry.refresh(profile({ environmentId, input: {} }));
      registry.refresh(statusAtom(environmentId));
    },
    learnNow: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-you:learn-now",
      tag: WS_METHODS.tareYouLearnNow,
      onSettled: (target, registry) =>
        Effect.sync(() => registry.refresh(statusAtom(target.environmentId))),
    }),
  };
}

/** A kept trait: a memory entry that says which kind of trait it is. */
export type TareTrait = TareMemoryEntry & { readonly trait: TareTraitKind };
/** A proposal that saves a trait when it is kept. */
export type TareTraitProposal = TareProposal & { readonly trait: TareTraitKind };

export interface TareTraitGroup {
  readonly kind: TareTraitKind;
  readonly traits: ReadonlyArray<TareTrait>;
}

export interface TareYouSections {
  /** Trait proposals waiting on the developer, longest waiting first. */
  readonly waiting: ReadonlyArray<TareTraitProposal>;
  /** The traits the profile is composed from, by kind, newest first; kinds with none left out. */
  readonly kept: ReadonlyArray<TareTraitGroup>;
  /** Kept traits since spoken against: out of the profile until the developer settles each. */
  readonly contested: ReadonlyArray<TareTrait>;
  /** Traits archived or replaced: no longer in the profile, still there to bring back. */
  readonly retired: ReadonlyArray<TareTrait>;
}

const isTrait = (entry: TareMemoryEntry): entry is TareTrait => entry.trait !== undefined;
const isTraitProposal = (proposal: TareProposal): proposal is TareTraitProposal =>
  proposal.trait !== undefined;

const newestFirst = (a: TareTrait, b: TareTrait) => {
  const [left, right] = [a.savedOn ?? "", b.savedOn ?? ""];
  if (left === right) return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  return left < right ? 1 : -1;
};

/** Whether a trait is in the profile, so told to the orchestrator and the supervisor. */
export const isTareTraitTold = (trait: Pick<TareTrait, "status" | "supersededBy">) =>
  trait.status === "active" && trait.supersededBy === null;

const isContested = (trait: Pick<TareTrait, "status" | "supersededBy">) =>
  trait.status === "contested" && trait.supersededBy === null;

/** The You page's sections, from the memory list the Library already holds. */
export function tareYouSections(
  list: Pick<TareMemoryList, "entries" | "proposals">,
): TareYouSections {
  const traits = list.entries.filter(isTrait);
  const live = traits.filter(isTareTraitTold);
  return {
    waiting: list.proposals.filter(isTraitProposal).sort((a, b) => a.at - b.at),
    kept: TARE_TRAIT_ORDER.map((kind) => ({
      kind,
      traits: live.filter((entry) => entry.trait === kind).sort(newestFirst),
    })).filter((group) => group.traits.length > 0),
    contested: traits.filter(isContested).sort(newestFirst),
    retired: traits
      .filter((entry) => !isTareTraitTold(entry) && !isContested(entry))
      .sort(newestFirst),
  };
}

/** The sections with only the traits and proposals that hold every word of a search. */
export function searchTareYouSections(sections: TareYouSections, query: string): TareYouSections {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return sections;
  const holds = (...texts: ReadonlyArray<string | null>) => {
    const text = texts.join("\n").toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const trait = (entry: TareTrait) => holds(entry.name, entry.body, entry.evidence);
  return {
    waiting: sections.waiting.filter((proposal) => holds(proposal.text, proposal.excerpt)),
    kept: sections.kept
      .map((group) => ({ kind: group.kind, traits: group.traits.filter(trait) }))
      .filter((group) => group.traits.length > 0),
    contested: sections.contested.filter(trait),
    retired: sections.retired.filter(trait),
  };
}

/** A group's heading on the You page. */
export function tareTraitGroupTitle(kind: TareTraitKind, resolve: M): string {
  switch (kind) {
    case "correction":
      return resolve(msg({ context: "heading: what the developer keeps correcting" })`Corrections`);
    case "decision":
      return resolve(msg({ context: "heading: how the developer decides" })`Decisions`);
    case "preference":
      return resolve(msg({ context: "heading: how the developer wants work done" })`Preferences`);
  }
}

/** The heading over contested traits, and the line under it saying what that means. */
export const tareContestedTraitsTitle = (resolve: M) =>
  resolve(msg({ context: "heading: kept traits something has since spoken against" })`Contested`);
export const tareContestedTraitsNote = (resolve: M) =>
  resolve(msg("Not told to tare's models until you settle them."));

/** Who a kept trait is told to now. */
export function tareTraitToldLine(
  trait: Pick<TareTrait, "status" | "supersededBy">,
  resolve: M,
): string {
  if (isTareTraitTold(trait)) {
    return resolve(msg("The orchestrator and the supervisor, in every project"));
  }
  return isContested(trait)
    ? resolve(msg("Nobody until you settle it"))
    : resolve(msg("Nobody while it is set aside"));
}

/** What one trait is, beside its words. */
export function tareTraitKindLabel(kind: TareTraitKind, resolve: M): string {
  switch (kind) {
    case "correction":
      return resolve(msg({ context: "one thing the developer keeps correcting" })`Correction`);
    case "decision":
      return resolve(msg({ context: "one way the developer decides" })`Decision`);
    case "preference":
      return resolve(msg({ context: "one way the developer wants work done" })`Preference`);
  }
}

/** The profile's size against its budget, and how many traits did not fit. */
export function tareYouProfileSizeLine(
  profile: Pick<TareYouProfile, "chars" | "budget" | "omitted">,
  resolve: M,
): string {
  const size = resolve(
    msg`${{ chars: profile.chars }} of ${{ budget: profile.budget }} characters`,
  );
  if (profile.omitted === 0) return size;
  return [
    size,
    resolve(
      msg`${plural(
        { count: profile.omitted },
        {
          one: part`${{ count: profile.omitted }} trait left out`,
          other: part`${{ count: profile.omitted }} traits left out`,
        },
      )}`,
    ),
  ].join(" · ");
}

/** Where learning about the developer stands: running, failed, or when it last ran. */
export function tareYouStatusLine(status: TareYouStatus, resolve: M, locale?: string): string {
  if (status.running) return resolve(msg("Reading your conversations across projects…"));
  if (status.error !== null) {
    return resolve(msg`The last pass failed: ${{ error: status.error }}`);
  }
  if (!status.modelAvailable) {
    return resolve(msg("No model is available on this machine to learn from your conversations."));
  }
  if (status.lastRunAt === null) {
    return resolve(msg("tare has not looked across your projects yet."));
  }
  const when = formatTareLearningTime(
    DateTime.formatIso(DateTime.makeUnsafe(status.lastRunAt * 1000)),
    locale,
  );
  const did = [
    resolve(
      msg`${plural(
        { count: status.sessionsRead },
        {
          one: part`Read ${{ count: status.sessionsRead }} conversation`,
          other: part`Read ${{ count: status.sessionsRead }} conversations`,
        },
      )}`,
    ),
    resolve(
      msg`${plural(
        { count: status.proposed },
        {
          one: part`${{ count: status.proposed }} trait proposed`,
          other: part`${{ count: status.proposed }} traits proposed`,
        },
      )}`,
    ),
  ].join(" · ");
  return `${resolve(msg`Last pass ${{ when }}.`)} ${did}`;
}

/** One row of the You page: a kept trait or a proposal for one. */
export type TareYouItem =
  | { readonly kind: "entry"; readonly key: string; readonly entry: TareTrait }
  | { readonly kind: "proposal"; readonly key: string; readonly proposal: TareTraitProposal };

/** The keys `tareMemoryRows` gives the same entry and proposal, so a link to one opens either page. */
export const tareTraitKey = (trait: Pick<TareTrait, "name">) => `entry:${trait.name}`;
export const tareTraitProposalKey = (proposal: Pick<TareTraitProposal, "id">) =>
  `proposal:${proposal.id}`;

/** The trait or trait proposal a row key names; null once it was decided, removed, or is no trait. */
export function tareYouItem(
  list: Pick<TareMemoryList, "entries" | "proposals">,
  key: string,
): TareYouItem | null {
  const entry = list.entries.filter(isTrait).find((candidate) => tareTraitKey(candidate) === key);
  if (entry !== undefined) return { kind: "entry", key, entry };
  const proposal = list.proposals
    .filter(isTraitProposal)
    .find((candidate) => tareTraitProposalKey(candidate) === key);
  return proposal === undefined ? null : { kind: "proposal", key, proposal };
}

export const tareYouSectionsEmpty = (sections: TareYouSections) =>
  sections.waiting.length === 0 &&
  sections.kept.length === 0 &&
  sections.contested.length === 0 &&
  sections.retired.length === 0;

/** The projects a trait's quotes were typed in, each once, in the order they are quoted. */
export function tareTraitProjects(excerpt: string | null | undefined): ReadonlyArray<string> {
  return [
    ...new Set(
      tareTraitQuotes(excerpt)
        .map((quote) => quote.project)
        .filter((project) => project !== ""),
    ),
  ];
}

/** A trait row's second line: the projects it was seen in; empty when its quotes name none. */
export function tareTraitSeenLine(excerpt: string | null | undefined, resolve: M): string {
  const projects = tareTraitProjects(excerpt);
  return projects.length === 0 ? "" : resolve(msg`Seen in ${{ projects: projects.join(", ") }}`);
}

/** The closed list of projects with their own profile, as the line that opens it. */
export function tareYouProjectsLine(count: number, resolve: M): string {
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} project has its own profile`,
        other: part`${{ count }} projects have their own profile`,
      },
    )}`,
  );
}

/** The button that opens and closes that list where a heading already gives the count. */
export const tareYouProjectsToggleLabel = (expanded: boolean, resolve: M): string =>
  expanded
    ? resolve(msg({ context: "button, collapses a list of projects" })`Hide projects`)
    : resolve(msg({ context: "button, opens a list of projects" })`Show projects`);

/** What is known of a repository's own profile: when it was built and from how many replies. */
export function tareYouProjectLine(
  project: Pick<TareYouProject, "builtOn" | "replies">,
  resolve: M,
  locale?: string,
): string {
  const { replies } = project;
  return [
    project.builtOn === null
      ? null
      : resolve(msg`Built ${{ day: formatTareLibraryDay(project.builtOn, locale) }}`),
    replies === null
      ? null
      : resolve(
          msg`${plural(
            { count: replies },
            {
              one: part`${{ count: replies }} reply`,
              other: part`${{ count: replies }} replies`,
            },
          )}`,
        ),
  ]
    .filter((piece) => piece !== null)
    .join(" · ");
}
