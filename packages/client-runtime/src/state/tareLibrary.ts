import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { type ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  type TareAutonomyDecisionEvent,
  type TareAutonomyDecisions,
} from "@t3tools/contracts/tare/supervisor";
import {
  TARE_MEMORY_SIGHTINGS,
  type TareAutonomyLevel,
  type TareAutonomyState,
  type TareMemoryAttention,
  type TareMemoryEntry,
  type TareMemoryList,
  type TareProjectTitles,
  type TareProposal,
  tareProposalIsQuiet,
  tareProposalNeedsYou,
  type TareSkill,
} from "@t3tools/contracts/tareLibrary";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural, type M } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type { NeedsYouDecision, NeedsYouDecisionSource } from "./needsYou.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";
import { tareMemoryMarks, tareMemoryUses } from "./tareMemoryActivity.ts";

// How often the autonomy control asks again while the supervisor is deciding, and for how long:
// the supervisor's own model calls give up well inside that, so a control still asking after it
// has lost its server, and stops.
const TARE_AUTONOMY_DECIDING_RECHECK_MS = 3_000;
const TARE_AUTONOMY_DECIDING_RECHECKS = 80;
// The supervisor hears of a stop on its own stream, so the read a stop sets off can land before
// it has begun to decide. One more read, this long after, catches that.
const TARE_AUTONOMY_STOP_RECHECK_MS = 1_500;

/**
 * The signal the autonomy query re-reads on: the conversation's run changing, which is when the
 * supervisor starts to decide, then every few seconds until it has. Nothing else says a decision
 * ended in silence.
 */
export function tareAutonomyRefreshSignal(
  shell:
    | Atom.Atom<{
        readonly latestRun: { readonly runId: string; readonly status: string } | null;
      } | null>
    | undefined,
  query: Atom.Atom<AsyncResult.AsyncResult<TareAutonomyState, unknown>>,
): Atom.Atom<string> {
  let rechecks = 0;
  let countedFor = "";
  let askedAgainFor = "";
  return Atom.make((get) => {
    const run = shell === undefined ? null : (get(shell)?.latestRun ?? null);
    const stop = `${run?.runId ?? ""}:${run?.status ?? ""}`;
    if (stop !== countedFor) {
      countedFor = stop;
      rechecks = 0;
    }
    const result = get(query);
    const state = Option.getOrNull(AsyncResult.value(result));
    const deciding = state?.deciding === true;
    // Only a conversation Tare3 carries on has a decision to wait for.
    const mayDecide =
      run?.status === "completed" &&
      state?.native === true &&
      (state.thread?.level ?? state.dial) !== "normal";
    const askAgain = deciding
      ? rechecks < TARE_AUTONOMY_DECIDING_RECHECKS
      : mayDecide && askedAgainFor !== stop;
    if (askAgain && !result.waiting) {
      // oxlint-disable-next-line effecttsgo/global-timers -- Mirrors `refreshEveryUntilFinal`, outside an Effect runtime.
      const handle = setTimeout(
        () => {
          askedAgainFor = stop;
          rechecks += 1;
          get.refreshSelf();
        },
        deciding ? TARE_AUTONOMY_DECIDING_RECHECK_MS : TARE_AUTONOMY_STOP_RECHECK_MS,
      );
      get.addFinalizer(() => clearTimeout(handle));
    }
    return `${stop}:${rechecks}`;
  });
}

export function createTareLibraryEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: {
    /** The conversation's shell: the supervisor decides when its latest run stops. */
    readonly threadShell?: (
      ref: ScopedThreadRef,
    ) => Atom.Atom<Pick<EnvironmentThreadShell, "latestRun"> | null>;
  } = {},
) {
  const memory = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-library:memory",
    tag: WS_METHODS.tareLibraryMemory,
    staleTimeMs: 10_000,
    idleTtlMs: 5 * 60_000,
  });
  const skills = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-library:skills",
    tag: WS_METHODS.tareLibrarySkills,
    staleTimeMs: 30_000,
    idleTtlMs: 5 * 60_000,
  });
  const skillRuns = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-library:skill-runs",
    tag: WS_METHODS.tareLibrarySkillRuns,
    staleTimeMs: 30_000,
    idleTtlMs: 60_000,
  });
  // Names and times only, asked again this often while a Memory screen reads it and never
  // otherwise, so the marks follow the conversations without a push channel.
  const activity = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-library:activity",
    tag: WS_METHODS.tareLibraryActivity,
    staleTimeMs: 10_000,
    idleTtlMs: 60_000,
    refreshIntervalMs: 12_000,
  });
  const memoryUses = Atom.family((environmentId: EnvironmentId) => {
    let held = tareMemoryUses(null);
    return Atom.make((get) => {
      const asked = get(activity({ environmentId, input: {} }));
      // A failed ask still carries the last answer, whose ages nothing counts forward here.
      held = tareMemoryUses(
        AsyncResult.isFailure(asked) ? null : Option.getOrNull(AsyncResult.value(asked)),
        held,
      );
      return held;
    });
  });
  const memoryMarks = Atom.family((environmentId: EnvironmentId) => {
    let held = tareMemoryMarks(new Map());
    return Atom.make((get) => {
      held = tareMemoryMarks(get(memoryUses(environmentId)), held);
      return held;
    });
  });
  // Counts only, so Needs you's badge can read it whenever the app runs.
  const attention = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-library:attention",
    tag: WS_METHODS.tareLibraryAttention,
    staleTimeMs: 60_000,
    idleTtlMs: 5 * 60_000,
  });
  const autonomy = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-autonomy",
    tag: WS_METHODS.tareAutonomyRead,
    staleTimeMs: 15_000,
    idleTtlMs: 60_000,
    // Read again when the conversation's run changes, which is when the supervisor starts to
    // decide, and every few seconds until it has: nothing else says a decision ended in silence.
    refreshTrigger: (target, query) =>
      tareAutonomyRefreshSignal(
        options.threadShell?.({
          environmentId: target.environmentId,
          threadId: target.input.threadId,
        }),
        query,
      ),
  });
  // Read when the control opens: the supervisor adds a decision each time the conversation stops.
  const autonomyDecisions = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-autonomy:decisions",
    tag: WS_METHODS.tareAutonomyDecisions,
    staleTimeMs: 2_000,
    idleTtlMs: 60_000,
  });
  // Every decision changes the memory list, so it is read again however the decision ended.
  const rereadMemory = (
    target: { readonly environmentId: EnvironmentId },
    registry: { readonly refresh: (atom: Atom.Atom<unknown>) => void },
  ) =>
    Effect.sync(() => {
      registry.refresh(memory({ environmentId: target.environmentId, input: {} }));
      registry.refresh(attention({ environmentId: target.environmentId, input: {} }));
      registry.refresh(activity({ environmentId: target.environmentId, input: {} }));
    });
  return {
    memory,
    /** Entries read or written lately, by name, for a list's rows and an entry's detail. */
    memoryUses,
    /** The same, as the map's rings: it changes less often than the labels do. */
    memoryMarks,
    skills,
    skillRuns,
    attention,
    autonomy,
    autonomyDecisions,
    setAutonomyDial: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-autonomy:set-dial",
      tag: WS_METHODS.tareAutonomySetDial,
      onSettled: (target, registry) =>
        Effect.sync(() => {
          const input = { threadId: target.input.threadId };
          registry.refresh(autonomy({ environmentId: target.environmentId, input }));
          // Turning the dial ends the run of carry-ons the count is of.
          registry.refresh(autonomyDecisions({ environmentId: target.environmentId, input }));
        }),
    }),
    confirm: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-library:confirm",
      tag: WS_METHODS.tareLibraryConfirm,
      onSettled: rereadMemory,
    }),
    archive: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-library:archive",
      tag: WS_METHODS.tareLibraryArchive,
      onSettled: rereadMemory,
    }),
    keep: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-library:keep",
      tag: WS_METHODS.tareLibraryKeep,
      onSettled: rereadMemory,
    }),
    keepRevised: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-library:keep-revised",
      tag: WS_METHODS.tareLibraryKeepRevised,
      onSettled: rereadMemory,
    }),
    reject: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-library:reject",
      tag: WS_METHODS.tareLibraryReject,
      onSettled: rereadMemory,
    }),
  };
}

/** One row of the Memory table: something tare keeps, or a proposal waiting on the developer. */
export type TareMemoryRow =
  | { readonly kind: "entry"; readonly key: string; readonly entry: TareMemoryEntry }
  | { readonly kind: "proposal"; readonly key: string; readonly proposal: TareProposal };

/** Why a row needs the developer, if it does; the order a row is shown in. */
export type TareMemoryState =
  | "proposed"
  | "contested"
  | "review-due"
  | "active"
  | "superseded"
  | "archived";

export function tareMemoryRowState(row: TareMemoryRow): TareMemoryState {
  if (row.kind === "proposal") return "proposed";
  const { entry } = row;
  if (entry.status === "archived") return "archived";
  if (entry.supersededBy !== null) return "superseded";
  if (entry.status === "contested") return "contested";
  return entry.due ? "review-due" : "active";
}

const NEEDS_A_LOOK: ReadonlySet<TareMemoryState> = new Set(["proposed", "contested", "review-due"]);
const STATE_ORDER: ReadonlyArray<TareMemoryState> = [
  "proposed",
  "contested",
  "review-due",
  "active",
  "superseded",
  "archived",
];

export type TareMemoryFilter =
  | { readonly kind: "all" }
  | { readonly kind: "needs-a-look" }
  | { readonly kind: "everywhere" }
  | { readonly kind: "project"; readonly project: string };

export const tareMemoryFilterKey = (filter: TareMemoryFilter) =>
  filter.kind === "project" ? `project:${filter.project}` : filter.kind;

export function tareMemoryFilterFromKey(key: string | undefined): TareMemoryFilter {
  if (key === "needs-a-look" || key === "everywhere" || key === "all") return { kind: key };
  if (key?.startsWith("project:") && key.length > "project:".length) {
    return { kind: "project", project: key.slice("project:".length) };
  }
  return { kind: "all" };
}

export function tareMemoryRows(list: TareMemoryList): ReadonlyArray<TareMemoryRow> {
  const rows: TareMemoryRow[] = [
    ...list.proposals.map((proposal) => ({
      kind: "proposal" as const,
      key: `proposal:${proposal.id}`,
      proposal,
    })),
    ...list.entries.map((entry) => ({ kind: "entry" as const, key: `entry:${entry.name}`, entry })),
  ];
  return rows
    .map((row, index) => ({ row, index, rank: STATE_ORDER.indexOf(tareMemoryRowState(row)) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ row }) => row);
}

const rowScope = (row: TareMemoryRow) =>
  row.kind === "entry" ? row.entry.scope : row.proposal.scope;
const rowProjects = (row: TareMemoryRow) =>
  row.kind === "entry" ? row.entry.projects : row.proposal.projects;
const rowText = (row: TareMemoryRow) =>
  row.kind === "entry"
    ? [row.entry.summary, row.entry.body, row.entry.name, ...row.entry.appliesWhen].join("\n")
    : [row.proposal.text, row.proposal.why, row.proposal.how, ...row.proposal.when].join("\n");

const HASH = /^[0-9a-f]{8,}$/;
const WORKTREE = /^(t3-[0-9a-f]{6,})-[0-9a-f]{8,}$/;

/**
 * A project's name as it is shown: the app project's title when `titles` has one, since memory is
 * filed under a repository's folder name, which can be `src`. A folder the server could not place
 * keeps its raw name (`nightshift__dispatch__ed8f73186fce`) less the hash, and is `unlinked`.
 * Never for a filter or anything sent to the server: those carry `name`.
 */
export function tareProjectLabel(
  name: string,
  titles?: TareProjectTitles,
): {
  readonly label: string;
  readonly unlinked: boolean;
} {
  const title = titles?.[name];
  if (title !== undefined) return { label: title, unlinked: false };
  const parts = name.split("__");
  if (parts.length > 1 && HASH.test(parts.at(-1) ?? "")) {
    return { label: parts.slice(0, -1).join(" / "), unlinked: true };
  }
  const worktree = WORKTREE.exec(name)?.[1];
  return worktree === undefined
    ? { label: name, unlinked: false }
    : { label: worktree, unlinked: true };
}

/** What to say beside a name `tareProjectLabel` calls unlinked, or null for a real project. */
export const tareProjectHint = (name: string, resolve: M) =>
  tareProjectLabel(name).unlinked
    ? resolve(
        msg({
          context: "beside a folder name that could not be matched to a project",
        })`unlinked folder`,
      )
    : null;

/**
 * The projects named anywhere in the library, for one chip each: the one holding the most entries
 * first, then the one with the most waiting.
 */
export function tareMemoryProjects(rows: ReadonlyArray<TareMemoryRow>): ReadonlyArray<string> {
  const counts = new Map<string, { held: number; all: number }>();
  for (const row of rows) {
    if (rowScope(row) !== "project") continue;
    for (const project of rowProjects(row)) {
      const count = counts.get(project) ?? { held: 0, all: 0 };
      counts.set(project, {
        held: count.held + (row.kind === "entry" ? 1 : 0),
        all: count.all + 1,
      });
    }
  }
  return [...counts]
    .sort((a, b) => b[1].held - a[1].held || b[1].all - a[1].all || a[0].localeCompare(b[0]))
    .map(([project]) => project);
}

/** A proposal tare is still counting sightings of is listed, and asks for no look. */
export const tareMemoryNeedsALook = (row: TareMemoryRow) =>
  row.kind === "proposal"
    ? !tareProposalIsQuiet(row.proposal)
    : NEEDS_A_LOOK.has(tareMemoryRowState(row));

export function filterTareMemoryRows(
  rows: ReadonlyArray<TareMemoryRow>,
  filter: TareMemoryFilter,
  query: string,
): ReadonlyArray<TareMemoryRow> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filter.kind === "needs-a-look" && !tareMemoryNeedsALook(row)) return false;
    if (filter.kind === "everywhere" && rowScope(row) !== "universal") return false;
    if (
      filter.kind === "project" &&
      !(rowScope(row) === "project" && rowProjects(row).includes(filter.project))
    ) {
      return false;
    }
    if (words.length === 0) return true;
    const text = rowText(row).toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export type TareSkillFilter = "all" | "needs-a-fix" | "live" | "shelved" | "drafts";

export const tareSkillFilterFromKey = (key: string | undefined): TareSkillFilter =>
  key === "needs-a-fix" || key === "live" || key === "shelved" || key === "drafts" ? key : "all";

export function filterTareSkills(
  skills: ReadonlyArray<TareSkill>,
  filter: TareSkillFilter,
  query: string,
): ReadonlyArray<TareSkill> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return skills
    .filter((skill) => {
      if (filter === "needs-a-fix" && !skill.needsFix) return false;
      if (filter === "live" && skill.state !== "live") return false;
      if (filter === "shelved" && skill.state !== "shelved") return false;
      if (filter === "drafts" && skill.state !== "draft") return false;
      if (words.length === 0) return true;
      const text = `${skill.name}\n${skill.description}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort(
      (a, b) =>
        Number(b.needsFix) - Number(a.needsFix) ||
        Number(b.state === "draft") - Number(a.state === "draft") ||
        Number(a.state === "shelved") - Number(b.state === "shelved") ||
        b.invocations - a.invocations ||
        a.name.localeCompare(b.name),
    );
}

/** The phone's Memory list: what needs the developer first, then what tare keeps, then the rest. */
export type TareMemoryGroupKey = "due" | "waiting" | "preferences" | "findings" | "set-aside";

export interface TareMemoryGroup {
  readonly key: TareMemoryGroupKey;
  readonly rows: ReadonlyArray<TareMemoryRow>;
}

const MEMORY_GROUP_ORDER: ReadonlyArray<TareMemoryGroupKey> = [
  "due",
  "waiting",
  "preferences",
  "findings",
  "set-aside",
];

function tareMemoryGroupOf(row: TareMemoryRow): TareMemoryGroupKey {
  switch (tareMemoryRowState(row)) {
    case "proposed":
      return "waiting";
    case "contested":
    case "review-due":
      return "due";
    case "active":
      return row.kind === "entry" && row.entry.kind === "preference" ? "preferences" : "findings";
    case "superseded":
    case "archived":
      return "set-aside";
  }
}

/** Rows in the order `tareMemoryRows` gives them, split into the groups that have any. */
export function groupTareMemoryRows(
  rows: ReadonlyArray<TareMemoryRow>,
): ReadonlyArray<TareMemoryGroup> {
  return MEMORY_GROUP_ORDER.map((key) => ({
    key,
    rows: rows.filter((row) => tareMemoryGroupOf(row) === key),
  })).filter((group) => group.rows.length > 0);
}

/** The phone's Skills list: what wants fixing or deciding, then what is used, then the shelf. */
export type TareSkillGroupKey = "needs-a-fix" | "drafts" | "used-most" | "live" | "shelved";

export interface TareSkillGroup {
  readonly key: TareSkillGroupKey;
  readonly skills: ReadonlyArray<TareSkill>;
}

const SKILL_GROUP_ORDER: ReadonlyArray<TareSkillGroupKey> = [
  "needs-a-fix",
  "drafts",
  "used-most",
  "live",
  "shelved",
];

function tareSkillGroupOf(skill: TareSkill): TareSkillGroupKey {
  if (skill.needsFix) return "needs-a-fix";
  if (skill.state === "draft") return "drafts";
  if (skill.state === "shelved") return "shelved";
  return skill.invocations > 0 ? "used-most" : "live";
}

export function groupTareSkills(skills: ReadonlyArray<TareSkill>): ReadonlyArray<TareSkillGroup> {
  return SKILL_GROUP_ORDER.map((key) => ({
    key,
    skills: skills
      .filter((skill) => tareSkillGroupOf(skill) === key)
      .sort(
        (a, b) =>
          (key === "used-most" ? b.invocations - a.invocations : 0) || a.name.localeCompare(b.name),
      ),
  })).filter((group) => group.skills.length > 0);
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** A `YYYY-MM-DD` day (or `YYYY-MM`) as `locale` writes it; the raw text otherwise. */
export function formatTareLibraryDay(day: string, locale?: string): string {
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(day);
  if (match === null) return day;
  const month = Number(match[2]);
  const date = Number(match[3] ?? "1");
  if (month < 1 || month > 12 || date < 1 || date > 31) return day;
  const key = locale ?? "";
  let formatter = dayFormatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    dayFormatters.set(key, formatter);
  }
  return formatter.format(Date.UTC(Number(match[1]), month - 1, date));
}

/** Where an entry or proposal is put in front of a prompt. */
export function tareWhere(
  scope: string,
  projects: ReadonlyArray<string>,
  tools: ReadonlyArray<string>,
  resolve: M,
  titles?: TareProjectTitles,
): string {
  return scope === "universal"
    ? resolve(msg({ context: "applies in every project" })`Everywhere`)
    : scope === "tool"
      ? tools.join(", ") || resolve(msg("Wherever its tools are used"))
      : projects.map((project) => tareProjectLabel(project, titles).label).join(", ") ||
        resolve(msg("One project"));
}

/** How far a thing is from being saved unasked: tare saves it at `TARE_MEMORY_SIGHTINGS`. */
export function tareSightingsLine(sightings: number, resolve: M): string {
  return resolve(
    msg({
      context: "how many conversations showed a thing tare may save, of how many it takes",
    })`seen ${{ count: sightings }} of ${{ needed: TARE_MEMORY_SIGHTINGS }} times`,
  );
}

/** How often a proposal was raised: against what it takes while tare waits for more of them. */
export function tareProposalSeen(proposal: TareProposal, resolve: M): string {
  const raised = proposal.sightings ?? proposal.also.length + 1;
  return tareProposalIsQuiet(proposal)
    ? tareSightingsLine(raised, resolve)
    : resolve(
        msg`${plural(
          { count: raised },
          {
            one: part`${{ count: raised }} conversation`,
            other: part`${{ count: raised }} conversations`,
          },
        )}`,
      );
}

/** The second line of a Memory row: where it applies, why it is listed, and how much it is used. */
export function tareMemoryRowLine(
  row: TareMemoryRow,
  resolve: M,
  locale?: string,
  titles?: TareProjectTitles,
): string {
  if (row.kind === "proposal") {
    const { proposal } = row;
    const where = tareWhere(proposal.scope, proposal.projects, proposal.tools, resolve, titles);
    // tare worked a link out from the two findings; no conversation raised it.
    if (proposal.kind === "link") {
      return [where, resolve(msg`linked from ${{ target: proposal.target }}`)].join(" · ");
    }
    return [where, tareProposalSeen(proposal, resolve)].join(" · ");
  }
  const { entry } = row;
  const state = tareMemoryRowState(row);
  const status =
    state === "review-due"
      ? resolve(msg`overdue since ${{ day: formatTareLibraryDay(entry.reviewBy, locale) }}`)
      : state === "contested"
        ? resolve(msg({ context: "memory state, a session saw it fail" })`disputed`)
        : state === "superseded"
          ? resolve(msg({ context: "memory state, another entry took its place" })`replaced`)
          : state === "archived"
            ? resolve(msg({ context: "memory state" })`archived`)
            : entry.lastConfirmed
              ? resolve(
                  msg`confirmed ${{ day: formatTareLibraryDay(entry.lastConfirmed, locale) }}`,
                )
              : null;
  const use =
    entry.injectedRecently > 0
      ? resolve(
          msg`${plural(
            { count: entry.injectedRecently },
            {
              one: part`used ${{ count: entry.injectedRecently }} time in 30 days`,
              other: part`used ${{ count: entry.injectedRecently }} times in 30 days`,
            },
          )}`,
        )
      : null;
  return [tareWhere(entry.scope, entry.projects, entry.tools, resolve, titles), status, use]
    .filter((piece) => piece !== null)
    .join(" · ");
}

export function tareSkillKind(skill: TareSkill, resolve: M): string {
  return skill.state === "draft"
    ? resolve(msg("draft by tare"))
    : skill.state === "shelved"
      ? resolve(msg({ context: "skill state, put away" })`shelved`)
      : skill.origin === "plugin"
        ? resolve(msg({ context: "skill from a Claude Code plugin" })`plugin`)
        : skill.kind === "agent"
          ? resolve(msg({ context: "a Claude Code subagent" })`agent`)
          : resolve(msg({ context: "skill state, Claude can use it" })`live`);
}

/**
 * How often lookup offered a skill and Claude then used it; empty when it was never offered or
 * tare has no index. How often it ran at all is `tareSkillRunsLine`.
 */
export function tareSkillUse(skill: TareSkill, indexed: boolean, resolve: M): string {
  if (!indexed || skill.offered <= 0) return "";
  return resolve(
    msg`offered ${{ offered: skill.offered }} · used ${{ used: skill.usedAfterOffer }}`,
  );
}

const NO_DECISIONS: ReadonlyArray<NeedsYouDecision> = [];

/** What a reject with no reason typed records: tare requires one, and shows it if the same thing is proposed again. */
export const TARE_QUICK_REJECT_REASON = "Rejected in Needs you without a reason.";
// The longest reason the reject RPC accepts.
const TARE_REJECT_REASON_MAX = 2000;

/**
 * Memory proposals waiting on the developer, for Needs you: keep one there, reject it with a line
 * on why not, or open it in the Library to edit it. One tare is still counting sightings of is
 * no row here (`tareProposalNeedsYou`). Labels arrive translated from the app.
 */
export function createTareProposalDecisionSource(input: {
  /** The machine whose tare the Library shows by default; null while none is connected. */
  readonly environmentIdAtom: Atom.Atom<EnvironmentId | null>;
  readonly memoryAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<TareMemoryList, unknown>>;
  readonly canDecideAtom: (environmentId: EnvironmentId) => Atom.Atom<boolean>;
  readonly labels: {
    readonly keep: string;
    readonly reject: string;
    readonly review: string;
    /** Names the reason field Reject opens, and hints that it may stay empty. */
    readonly rejectReason: string;
    readonly rejectReasonHint: string;
  };
  readonly keep: (environmentId: EnvironmentId, proposal: TareProposal) => Promise<unknown>;
  readonly reject: (
    environmentId: EnvironmentId,
    proposal: TareProposal,
    reason: string,
  ) => Promise<unknown>;
  readonly review: (environmentId: EnvironmentId, proposal: TareProposal) => Promise<unknown>;
}): NeedsYouDecisionSource {
  const decisionsAtom = Atom.make((get): ReadonlyArray<NeedsYouDecision> => {
    const environmentId = get(input.environmentIdAtom);
    if (environmentId === null) return NO_DECISIONS;
    const list = AsyncResult.getOrElse(get(input.memoryAtom(environmentId)), () => null);
    const waiting = list?.proposals.filter(tareProposalNeedsYou) ?? [];
    if (waiting.length === 0) return NO_DECISIONS;
    const canDecide = get(input.canDecideAtom(environmentId));
    return waiting.map((proposal) => ({
      key: `tare-proposal:${environmentId}:${proposal.id}`,
      kind: proposal.trait === undefined ? "memory" : "trait",
      where:
        proposal.scope === "universal"
          ? null
          : (proposal.scope === "tool"
              ? proposal.tools
              : proposal.projects.map((name) => tareProjectLabel(name, list?.projectTitles).label)
            ).join(", ") || null,
      text: proposal.text,
      raisedAt: DateTime.formatIso(DateTime.makeUnsafe(proposal.at * 1000)),
      actions: [
        ...(canDecide
          ? [
              {
                id: "keep",
                label: input.labels.keep,
                primary: true,
                run: () => input.keep(environmentId, proposal),
              },
              {
                id: "reject",
                label: input.labels.reject,
                prompt: {
                  label: input.labels.rejectReason,
                  placeholder: input.labels.rejectReasonHint,
                  optional: true,
                },
                run: (text?: string) =>
                  input.reject(
                    environmentId,
                    proposal,
                    text?.trim().slice(0, TARE_REJECT_REASON_MAX) || TARE_QUICK_REJECT_REASON,
                  ),
              },
            ]
          : []),
        {
          id: "review",
          label: input.labels.review,
          run: () => input.review(environmentId, proposal),
        },
      ],
    }));
  }).pipe(Atom.withLabel("tare-library:proposal-decisions"));
  return { id: "tare-library:proposals", decisionsAtom };
}

/**
 * The `tare memory: …` line as Needs you rows: one for the proposals waiting, one for what is due
 * for review. Copy arrives translated; `open` shows them in the Library.
 */
export function tareMemoryNeedsYouDecisions(input: {
  readonly attention: TareMemoryAttention | null;
  readonly proposalsText: (count: number) => string;
  readonly dueText: (count: number) => string;
  readonly openLabel: string;
  readonly open: () => Promise<unknown>;
}): ReadonlyArray<NeedsYouDecision> {
  const attention = input.attention;
  if (attention === null) return [];
  const actions = [{ id: "open", label: input.openLabel, primary: true, run: input.open }];
  const decisions: NeedsYouDecision[] = [];
  if (attention.proposals > 0) {
    decisions.push({
      key: "tare-memory:proposals",
      kind: "memory",
      where: null,
      text: input.proposalsText(attention.proposals),
      raisedAt:
        attention.oldestProposalAt === null
          ? ""
          : DateTime.formatIso(DateTime.makeUnsafe(attention.oldestProposalAt * 1000)),
      actions,
    });
  }
  if (attention.due > 0) {
    decisions.push({
      key: "tare-memory:due",
      kind: "memory",
      where: null,
      text: input.dueText(attention.due),
      raisedAt: attention.oldestDue ?? "",
      actions,
    });
  }
  return decisions;
}

/**
 * Where tare's autonomy meets a conversation's modes. Autonomy decides whether a stop is carried
 * on, and at `high` the supervisor answers approvals itself, so only plan mode undercuts the dial.
 */
export type TareAutonomyFit =
  /** Nothing in the way: what the dial carries on, the permission mode lets run. */
  | "fits"
  /** In plan mode the agent only plans; carrying on adds plans, not work. */
  | "plans-only";

export function tareAutonomyFit(input: {
  readonly level: TareAutonomyLevel;
  readonly interactionMode: ProviderInteractionMode;
}): TareAutonomyFit {
  if (input.level === "normal") return "fits";
  return input.interactionMode === "plan" ? "plans-only" : "fits";
}

/** Why the level shown may not be what happens: the conversation set its own, or its modes hold it back. */
export function tareAutonomyNotes(
  input: { readonly own: boolean; readonly fit: TareAutonomyFit },
  resolve: M,
): ReadonlyArray<string> {
  return [
    ...(input.own
      ? [
          resolve(
            msg(
              "This conversation set its own level with /autonomy. Type /autonomy normal in it to follow the dial again.",
            ),
          ),
        ]
      : []),
    ...(input.fit === "plans-only"
      ? [resolve(msg("In plan mode, carrying on only adds to the plan."))]
      : []),
  ];
}

const CLAUDE_DRIVER = "claudeAgent";

/**
 * Whether tare's autonomy acts on a conversation, so the control is worth showing. Tare3's own
 * supervisor (`native`) acts on any provider; tare's Claude Code hooks only on Claude. A
 * conversation an agent started for itself (a subagent, a delegated task, a workflow step) stays
 * at normal off the dial, so it has no control either.
 */
export function tareAutonomyApplies(input: {
  readonly thread: {
    readonly lineage: {
      readonly relationshipToParent: "fork" | "subagent" | null;
      readonly workflowStep?: boolean | undefined;
    };
    readonly delegatedFrom?: unknown;
    readonly modelSelection: { readonly instanceId: string };
    readonly runtime?: { readonly providerInstanceId: string } | null | undefined;
  };
  readonly providers:
    | ReadonlyArray<{ readonly instanceId: string; readonly driver: string }>
    | undefined;
  /** `TareAutonomyState.native`: this server's supervisor carries the conversation on itself. */
  readonly native?: boolean | undefined;
}): boolean {
  const { thread } = input;
  if (
    thread.lineage.relationshipToParent === "subagent" ||
    thread.lineage.workflowStep === true ||
    thread.delegatedFrom != null
  ) {
    return false;
  }
  if (input.native === true) return true;
  const instanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  const provider = input.providers?.find((candidate) => candidate.instanceId === instanceId);
  return provider?.driver === CLAUDE_DRIVER;
}

export const TARE_AUTONOMY_LEVELS: ReadonlyArray<TareAutonomyLevel> = ["normal", "medium", "high"];

/**
 * Whether choosing `level` on the control changes anything: it turns the dial, or brings down a
 * conversation whose own level (`/autonomy` typed in it) is above it.
 */
export function tareAutonomyChoiceChanges(
  state: Pick<TareAutonomyState, "dial" | "thread">,
  level: TareAutonomyLevel,
): boolean {
  if (level !== state.dial) return true;
  return (
    state.thread?.from === "own" &&
    TARE_AUTONOMY_LEVELS.indexOf(state.thread.level) > TARE_AUTONOMY_LEVELS.indexOf(level)
  );
}

/** The dial's three levels as every client names them. */
export function tareAutonomyLevelCopy(
  m: M,
): Record<TareAutonomyLevel, { readonly label: string; readonly detail: string }> {
  return {
    normal: {
      label: m(msg({ context: "autonomy level" })`Normal`),
      detail: m(msg("Stops when it stops")),
    },
    medium: {
      label: m(msg({ context: "autonomy level" })`Medium`),
      detail: m(msg("A supervisor reviews each stop and carries on")),
    },
    high: {
      label: m(msg({ context: "autonomy level" })`High`),
      detail: m(msg("Carries on as you while you are away")),
    },
  };
}

/**
 * What the control says while Tare3's supervisor works out what to do about the conversation's
 * last stop, and how to call it off. Null when it is not deciding, or the conversation is already
 * running again.
 */
export function tareAutonomyDeciding(
  input: {
    readonly state: Pick<TareAutonomyState, "deciding"> | null;
    readonly thread: { readonly latestRun: { readonly status: string } | null } | null;
  },
  m: M,
): { readonly label: string; readonly status: string; readonly detail: string } | null {
  if (input.state?.deciding !== true || input.thread?.latestRun?.status !== "completed") {
    return null;
  }
  return {
    label: m(msg({ context: "autonomy supervisor is choosing its next step" })`Deciding…`),
    status: m(msg("tare is deciding what to do next")),
    detail: m(
      msg("tare is deciding whether to carry this conversation on. Choose Normal to stop it."),
    ),
  };
}

const TARE_AUTONOMY_ACTIVITY_ROWS = 3;

export interface TareAutonomyActivity {
  /** "Carried on 3 of 25 times in a row", or null while the conversation is the developer's. */
  readonly carriedOn: string | null;
  /** The last decisions, newest first: what the supervisor did and why. */
  readonly rows: ReadonlyArray<{
    readonly key: string;
    readonly event: TareAutonomyDecisionEvent;
    readonly title: string;
    readonly why: string;
    readonly at: string;
  }>;
}

/** What tare's supervisor did at this conversation's last stops, as the autonomy control shows it. */
export function tareAutonomyActivity(
  decisions: TareAutonomyDecisions | null,
  m: M,
): TareAutonomyActivity {
  if (decisions === null) return { carriedOn: null, rows: [] };
  const title: Record<TareAutonomyDecisionEvent, string> = {
    reprompt: m(msg({ context: "autonomy decision" })`Carried on`),
    handback: m(msg({ context: "autonomy decision" })`Handed back to you`),
    // Not on the developer: on a build or a task of its own that wakes it when it ends.
    waiting: m(msg({ context: "autonomy decision" })`Let it wait`),
    stop: m(msg({ context: "autonomy decision" })`Left it stopped`),
  };
  const { carriedOn: count, limit } = decisions;
  return {
    carriedOn:
      count > 0
        ? m(
            msg`${plural(
              { count },
              {
                one: part`Carried on ${{ count }} time in a row, of ${{ limit }} at most`,
                other: part`Carried on ${{ count }} times in a row, of ${{ limit }} at most`,
              },
            )}`,
          )
        : null,
    rows: decisions.decisions.slice(0, TARE_AUTONOMY_ACTIVITY_ROWS).map((decision, index) => ({
      key: `${decision.at}:${index}`,
      event: decision.event,
      title: title[decision.event],
      why: decision.why,
      at: decision.at,
    })),
  };
}

/** Where a Library command lands: a view of the Library, or the memory map over it. */
export type TareLibraryCommandTarget =
  | {
      readonly kind: "view";
      readonly view: "memory" | "pages" | "skills" | "learning";
      readonly coverage: boolean;
    }
  | { readonly kind: "map" };

export interface TareLibraryCommand {
  readonly key: string;
  readonly title: string;
  readonly searchTerms: ReadonlyArray<string>;
  readonly target: TareLibraryCommandTarget;
}

/** The command palette's ways into the Library's views, the same on every mobile client. */
export function tareLibraryCommands(m: M): ReadonlyArray<TareLibraryCommand> {
  return [
    {
      key: "library-skills",
      title: m(msg("Open skills")),
      searchTerms: ["library", "agents", "plugins", "shelved", "tare"],
      target: { kind: "view", view: "skills", coverage: false },
    },
    {
      key: "library-pages",
      title: m(msg("Open memory pages")),
      searchTerms: ["library", "wiki", "project", "tool", "tare", "read"],
      target: { kind: "view", view: "pages", coverage: false },
    },
    {
      key: "library-memory-coverage",
      title: m(msg("Open memory coverage")),
      searchTerms: ["library", "projects", "unused", "never read", "tare"],
      target: { kind: "view", view: "memory", coverage: true },
    },
    {
      key: "library-learning",
      title: m(msg("Open learning")),
      searchTerms: ["library", "learner", "lessons", "drafts", "tare", "learn pass"],
      target: { kind: "view", view: "learning", coverage: false },
    },
    {
      key: "library-memory-map",
      title: m(msg("Open memory map")),
      searchTerms: ["library", "memory", "map", "graph", "brain", "visualise", "links", "tare"],
      target: { kind: "map" },
    },
  ];
}
