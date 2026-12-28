import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  type TareLearningPass,
  type TareLearningStatus,
  type TareLesson,
  type TareLessonList,
  type TareMemoryOutcome,
  type TareSkillDraftList,
  type TareSkillDraftSummary,
} from "@t3tools/contracts/tare/learning";
import { tareSeenTooFew, type TareSkill } from "@t3tools/contracts/tareLibrary";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural, type M } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { NeedsYouDecision, NeedsYouDecisionSource } from "./needsYou.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";
import { tareSightingsLine } from "./tareLibrary.ts";

type Target = { readonly environmentId: EnvironmentId };

// A pass ends in silence, so the status is asked again this often while one runs, and for this
// long: a pass still running after that has lost its server.
const TARE_LEARNING_RUNNING_RECHECK_MS = 3_000;
const TARE_LEARNING_RUNNING_RECHECKS = 400;

/**
 * The signal the learning queries re-read on: every few seconds while a pass runs, so the status
 * sees it end, and once more when it has, so the lists show what the pass left.
 */
export function tareLearningPassSignal(
  status: Atom.Atom<AsyncResult.AsyncResult<{ readonly running: boolean }, unknown>>,
): Atom.Atom<string> {
  let rechecks = 0;
  let ended = 0;
  let wasRunning = false;
  return Atom.make((get) => {
    const result = get(status);
    const state = Option.getOrNull(AsyncResult.value(result));
    if (state !== null) {
      if (wasRunning && !state.running) {
        ended += 1;
        rechecks = 0;
      }
      wasRunning = state.running;
    }
    if (state?.running === true && !result.waiting && rechecks < TARE_LEARNING_RUNNING_RECHECKS) {
      // oxlint-disable-next-line effecttsgo/global-timers -- Mirrors `refreshEveryUntilFinal`, outside an Effect runtime.
      const handle = setTimeout(() => {
        rechecks += 1;
        get.refreshSelf();
      }, TARE_LEARNING_RUNNING_RECHECK_MS);
      get.addFinalizer(() => clearTimeout(handle));
    }
    return `${ended}:${rechecks}`;
  });
}
type Refresher = { readonly refresh: (atom: Atom.Atom<unknown>) => void };

export function createTareLearningEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: {
    /** The Library's skill list, which an accepted or rejected draft changes. */
    readonly skillsAtom: (target: Target & { readonly input: {} }) => Atom.Atom<unknown>;
  },
) {
  const status = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-learning:status",
    tag: WS_METHODS.tareLearningStatus,
    staleTimeMs: 15_000,
    idleTtlMs: 5 * 60_000,
    refreshTrigger: (_target, query) => tareLearningPassSignal(query),
  });
  // Counts the passes seen to end, so the lists are read again once and not on every recheck.
  const passesEnded = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get) => get(tareLearningPassSignal(status({ environmentId, input: {} }))).split(":")[0],
    ),
  );
  const afterPass = (target: Target) => passesEnded(target.environmentId);
  const lessons = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-learning:lessons",
    tag: WS_METHODS.tareLearningLessons,
    staleTimeMs: 60_000,
    idleTtlMs: 5 * 60_000,
    refreshTrigger: afterPass,
  });
  const drafts = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-learning:drafts",
    tag: WS_METHODS.tareLearningDrafts,
    staleTimeMs: 60_000,
    idleTtlMs: 5 * 60_000,
    refreshTrigger: afterPass,
  });
  const draft = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-learning:draft",
    tag: WS_METHODS.tareLearningDraft,
    staleTimeMs: 60_000,
    idleTtlMs: 60_000,
  });
  const outcomes = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:tare-learning:outcomes",
    tag: WS_METHODS.tareLearningOutcomes,
    staleTimeMs: 60_000,
    idleTtlMs: 5 * 60_000,
    refreshTrigger: afterPass,
  });
  const lessonsAtom = (environmentId: EnvironmentId) => lessons({ environmentId, input: {} });
  const draftsAtom = (environmentId: EnvironmentId) => drafts({ environmentId, input: {} });
  const rereadLessons = (target: Target, registry: Refresher) =>
    Effect.sync(() => registry.refresh(lessonsAtom(target.environmentId)));
  const rereadDrafts = (target: Target, registry: Refresher) =>
    Effect.sync(() => {
      registry.refresh(draftsAtom(target.environmentId));
      registry.refresh(options.skillsAtom({ environmentId: target.environmentId, input: {} }));
    });
  /** Everything a pass can change, for a page that asks to look again. */
  const reread = (environmentId: EnvironmentId, registry: Refresher) => {
    registry.refresh(status({ environmentId, input: {} }));
    registry.refresh(lessonsAtom(environmentId));
    registry.refresh(draftsAtom(environmentId));
    registry.refresh(outcomes({ environmentId, input: {} }));
  };
  return {
    status,
    lessons: lessonsAtom,
    drafts: draftsAtom,
    draft,
    outcomes,
    reread,
    runNow: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-learning:run-now",
      tag: WS_METHODS.tareLearningRunNow,
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(status({ environmentId: target.environmentId, input: {} })),
        ),
    }),
    settleLesson: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-learning:settle-lesson",
      tag: WS_METHODS.tareLearningSettleLesson,
      onSettled: rereadLessons,
    }),
    reproposeLesson: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-learning:repropose-lesson",
      tag: WS_METHODS.tareLearningReproposeLesson,
      onSettled: rereadLessons,
    }),
    acceptDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-learning:accept-draft",
      tag: WS_METHODS.tareLearningAcceptDraft,
      onSettled: rereadDrafts,
    }),
    rejectDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:tare-learning:reject-draft",
      tag: WS_METHODS.tareLearningRejectDraft,
      onSettled: rereadDrafts,
    }),
  };
}

/** One row of the Learning page: something to decide, or how an injected entry fared. */
export type TareLearningRow =
  | { readonly kind: "lesson"; readonly key: string; readonly lesson: TareLesson }
  | { readonly kind: "draft"; readonly key: string; readonly draft: TareSkillDraftSummary }
  | { readonly kind: "outcome"; readonly key: string; readonly outcome: TareMemoryOutcome };

export type TareLearningGroupKey = "lessons" | "drafts" | "outcomes" | "settled";

export type TareLearningFilter = "all" | "to-decide" | "lessons" | "drafts" | "outcomes";

export const tareLearningFilterFromKey = (key: string | undefined): TareLearningFilter =>
  key === "to-decide" || key === "lessons" || key === "drafts" || key === "outcomes" ? key : "all";

export function tareLearningGroupOf(row: TareLearningRow): TareLearningGroupKey {
  if (row.kind === "draft") return "drafts";
  if (row.kind === "outcome") return "outcomes";
  return row.lesson.status === "proposed" ? "lessons" : "settled";
}

const GROUP_ORDER: ReadonlyArray<TareLearningGroupKey> = [
  "lessons",
  "drafts",
  "outcomes",
  "settled",
];

/** What waits on the developer first, then how memory held up, then the lessons already settled. */
export function tareLearningRows(input: {
  readonly lessons: ReadonlyArray<TareLesson>;
  readonly drafts: ReadonlyArray<TareSkillDraftSummary>;
  readonly outcomes: ReadonlyArray<TareMemoryOutcome>;
}): ReadonlyArray<TareLearningRow> {
  const rows: TareLearningRow[] = [
    ...input.lessons.map((lesson) => ({
      kind: "lesson" as const,
      key: `lesson:${lesson.number}`,
      lesson,
    })),
    ...input.drafts.map((draft) => ({ kind: "draft" as const, key: `draft:${draft.name}`, draft })),
    ...input.outcomes.map((outcome) => ({
      kind: "outcome" as const,
      key: `outcome:${outcome.name}`,
      outcome,
    })),
  ];
  return rows
    .map((row, index) => ({ row, index, rank: GROUP_ORDER.indexOf(tareLearningGroupOf(row)) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ row }) => row);
}

export const tareLearningRowTitle = (row: TareLearningRow) =>
  row.kind === "lesson"
    ? row.lesson.rule
    : row.kind === "draft"
      ? row.draft.name
      : row.outcome.name;

const rowText = (row: TareLearningRow) =>
  row.kind === "lesson"
    ? [row.lesson.rule, row.lesson.why, row.lesson.project].join("\n")
    : row.kind === "draft"
      ? `${row.draft.name}\n${row.draft.description}`
      : row.outcome.name;

/** The count, while it is still short of what it takes for tare to save the thing unasked. */
const short = (sightings: number | undefined) =>
  tareSeenTooFew(sightings) ? sightings : undefined;

const lessonShort = (lesson: TareLesson) =>
  lesson.status === "proposed" ? short(lesson.sightings) : undefined;

/** Waiting on the developer. One tare is still counting sightings of is listed and asks nothing. */
export const tareLearningNeedsDeciding = (row: TareLearningRow) =>
  row.kind === "lesson"
    ? row.lesson.status === "proposed" && lessonShort(row.lesson) === undefined
    : row.kind === "draft" && short(row.draft.sightings) === undefined;

export function filterTareLearningRows(
  rows: ReadonlyArray<TareLearningRow>,
  filter: TareLearningFilter,
  query: string,
): ReadonlyArray<TareLearningRow> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filter === "to-decide" && !tareLearningNeedsDeciding(row)) return false;
    if (filter === "lessons" && row.kind !== "lesson") return false;
    if (filter === "drafts" && row.kind !== "draft") return false;
    if (filter === "outcomes" && row.kind !== "outcome") return false;
    if (words.length === 0) return true;
    const text = rowText(row).toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export interface TareLearningGroup {
  readonly key: TareLearningGroupKey;
  readonly rows: ReadonlyArray<TareLearningRow>;
}

/** Rows in the order `tareLearningRows` gives them, split into the groups that have any. */
export function groupTareLearningRows(
  rows: ReadonlyArray<TareLearningRow>,
): ReadonlyArray<TareLearningGroup> {
  return GROUP_ORDER.map((key) => ({
    key,
    rows: rows.filter((row) => tareLearningGroupOf(row) === key),
  })).filter((group) => group.rows.length > 0);
}

export function tareLearningGroupTitle(key: TareLearningGroupKey, resolve: M): string {
  switch (key) {
    case "lessons":
      return resolve(msg({ context: "rules tare would add to CLAUDE.md" })`Lessons to decide`);
    case "drafts":
      return resolve(msg("Skill drafts to decide"));
    case "outcomes":
      return resolve(msg("How memory held up"));
    case "settled":
      return resolve(msg({ context: "lessons already accepted or rejected" })`Settled lessons`);
  }
}

export function tareLessonState(lesson: TareLesson, resolve: M): string {
  const seen = lessonShort(lesson);
  return lesson.status === "accepted"
    ? resolve(msg({ context: "lesson state" })`added to CLAUDE.md`)
    : lesson.status === "rejected"
      ? resolve(msg({ context: "lesson state" })`rejected`)
      : seen === undefined
        ? resolve(msg({ context: "lesson state" })`waiting for you`)
        : tareSightingsLine(seen, resolve);
}

/** The second line of a Learning row. */
export function tareLearningRowLine(row: TareLearningRow, resolve: M): string {
  if (row.kind === "lesson") {
    return [row.lesson.project, tareLessonState(row.lesson, resolve)].filter(Boolean).join(" · ");
  }
  if (row.kind === "draft") {
    const seen = short(row.draft.sightings);
    return [
      row.draft.description,
      ...(seen === undefined ? [] : [tareSightingsLine(seen, resolve)]),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const { outcome } = row;
  return [
    resolve(
      msg`${plural(
        { count: outcome.used },
        {
          one: part`given to ${{ count: outcome.used }} conversation`,
          other: part`given to ${{ count: outcome.used }} conversations`,
        },
      )}`,
    ),
    resolve(msg`held up in ${{ held: outcome.held }}`),
    ...(outcome.disputed > 0 ? [resolve(msg`corrected in ${{ disputed: outcome.disputed }}`)] : []),
  ].join(" · ");
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();

/** An ISO stamp as `locale` writes a day and time; the raw text when it is not one. */
export function formatTareLearningTime(stamp: string, locale?: string): string {
  const at = Date.parse(stamp);
  if (Number.isNaN(at)) return stamp;
  const key = locale ?? "";
  let formatter = timeFormatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
    timeFormatters.set(key, formatter);
  }
  return formatter.format(at);
}

/** What the last pass did, as the pieces of one line; empty when it found nothing. */
function tareLearningPassPieces(pass: TareLearningPass, resolve: M): ReadonlyArray<string> {
  const proposed = pass.findings.filter((finding) => finding.startsWith("proposed ")).length;
  const harvested = pass.findings.length - proposed;
  const counted = (count: number, text: string) => (count > 0 ? [text] : []);
  return [
    resolve(
      msg`${plural(
        { count: pass.reflected },
        {
          one: part`read ${{ count: pass.reflected }} conversation`,
          other: part`read ${{ count: pass.reflected }} conversations`,
        },
      )}`,
    ),
    ...counted(
      pass.memories.length,
      resolve(
        msg`${plural(
          { count: pass.memories.length },
          {
            one: part`${{ count: pass.memories.length }} project memory written`,
            other: part`${{ count: pass.memories.length }} project memories written`,
          },
        )}`,
      ),
    ),
    ...counted(
      proposed,
      resolve(
        msg`${plural(
          { count: proposed },
          {
            one: part`${{ count: proposed }} finding proposed`,
            other: part`${{ count: proposed }} findings proposed`,
          },
        )}`,
      ),
    ),
    ...counted(
      harvested,
      resolve(
        msg`${plural(
          { count: harvested },
          {
            one: part`${{ count: harvested }} finding kept from fix commits`,
            other: part`${{ count: harvested }} findings kept from fix commits`,
          },
        )}`,
      ),
    ),
    ...counted(
      pass.lessons,
      resolve(
        msg`${plural(
          { count: pass.lessons },
          {
            one: part`${{ count: pass.lessons }} lesson`,
            other: part`${{ count: pass.lessons }} lessons`,
          },
        )}`,
      ),
    ),
    ...counted(
      pass.drafts.length,
      resolve(
        msg`${plural(
          { count: pass.drafts.length },
          {
            one: part`${{ count: pass.drafts.length }} skill drafted`,
            other: part`${{ count: pass.drafts.length }} skills drafted`,
          },
        )}`,
      ),
    ),
    ...counted(
      pass.errors.length,
      resolve(
        msg`${plural(
          { count: pass.errors.length },
          {
            one: part`${{ count: pass.errors.length }} error`,
            other: part`${{ count: pass.errors.length }} errors`,
          },
        )}`,
      ),
    ),
  ];
}

/** Where learning stands: when it last ran and when it runs next. */
export function tareLearningStatusLine(
  status: TareLearningStatus,
  resolve: M,
  locale?: string,
): string {
  if (status.standingDown === "python-timer") {
    return resolve(
      msg`The Python tare's timer learns on this machine, so Tare3 leaves it alone. Remove the timer with ${{ command: "tare learn --uninstall" }} to let Tare3 learn.`,
    );
  }
  if (status.standingDown === "python-forced") {
    return resolve(msg("This server leaves learning to the Python tare."));
  }
  if (status.running) return resolve(msg("Reading recent conversations…"));
  const last = status.lastPass;
  const next =
    status.nextPassAt === null
      ? null
      : resolve(msg`Next pass ${{ when: formatTareLearningTime(status.nextPassAt, locale) }}.`);
  if (last === null) {
    return [resolve(msg("tare has not read your conversations on this machine yet.")), next]
      .filter((piece) => piece !== null)
      .join(" ");
  }
  return [resolve(msg`Last pass ${{ when: formatTareLearningTime(last.started, locale) }}.`), next]
    .filter((piece) => piece !== null)
    .join(" ");
}

/** What the last pass did, as a list on one line; empty while a pass runs or before the first. */
export function tareLearningPassLine(status: TareLearningStatus, resolve: M): string {
  return status.running || status.standingDown !== null || status.lastPass === null
    ? ""
    : tareLearningPassPieces(status.lastPass, resolve).join(" · ");
}

/** A draft's name as the learner knows it: its folder, which the skill's own name may not match. */
export function tareSkillDraftName(skill: Pick<TareSkill, "state" | "path">): string | null {
  if (skill.state !== "draft") return null;
  const parts = skill.path.split(/[\\/]/).filter(Boolean);
  const folder = parts.at(-1) === "SKILL.md" ? parts.at(-2) : parts.at(-1);
  return folder !== undefined && /^[a-z0-9][a-z0-9-]{0,80}$/.test(folder) ? folder : null;
}

const NO_DECISIONS: ReadonlyArray<NeedsYouDecision> = [];

/**
 * Lessons and skill drafts waiting on the developer, for Needs you: accept or reject one there,
 * or open Learning to read it whole. One tare is still counting sightings of is no row here.
 * Labels arrive translated from the app.
 */
export function createTareLearningDecisionSource(input: {
  /** The machine whose tare the Library shows by default; null while none is connected. */
  readonly environmentIdAtom: Atom.Atom<EnvironmentId | null>;
  readonly lessonsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<TareLessonList, unknown>>;
  readonly draftsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<TareSkillDraftList, unknown>>;
  readonly canDecideAtom: (environmentId: EnvironmentId) => Atom.Atom<boolean>;
  readonly labels: {
    readonly acceptLesson: string;
    readonly acceptDraft: string;
    readonly reject: string;
    readonly review: string;
    /** Names the field Reject opens, and hints that it may stay empty. */
    readonly rejectReason: string;
    readonly rejectReasonHint: string;
  };
  readonly acceptLesson: (environmentId: EnvironmentId, lesson: TareLesson) => Promise<unknown>;
  readonly acceptDraft: (
    environmentId: EnvironmentId,
    draft: TareSkillDraftSummary,
  ) => Promise<unknown>;
  readonly rejectLesson: (environmentId: EnvironmentId, lesson: TareLesson) => Promise<unknown>;
  readonly rejectDraft: (
    environmentId: EnvironmentId,
    draft: TareSkillDraftSummary,
  ) => Promise<unknown>;
  readonly review: (environmentId: EnvironmentId, rowKey: string) => Promise<unknown>;
}): NeedsYouDecisionSource {
  const decisionsAtom = Atom.make((get): ReadonlyArray<NeedsYouDecision> => {
    const environmentId = get(input.environmentIdAtom);
    if (environmentId === null) return NO_DECISIONS;
    const lessons =
      AsyncResult.getOrElse(get(input.lessonsAtom(environmentId)), () => null)?.lessons.filter(
        (lesson) => lesson.status === "proposed" && !tareSeenTooFew(lesson.sightings),
      ) ?? [];
    const drafts =
      AsyncResult.getOrElse(get(input.draftsAtom(environmentId)), () => null)?.drafts.filter(
        (draft) => !tareSeenTooFew(draft.sightings),
      ) ?? [];
    if (lessons.length === 0 && drafts.length === 0) return NO_DECISIONS;
    const canDecide = get(input.canDecideAtom(environmentId));
    const actions = (
      key: string,
      label: string,
      run: () => Promise<unknown>,
      reject: () => Promise<unknown>,
    ) => [
      ...(canDecide
        ? [
            { id: "accept", label, primary: true, run },
            {
              id: "reject",
              label: input.labels.reject,
              // Neither keeps a reason: the field is the step that stops one press rejecting.
              prompt: {
                label: input.labels.rejectReason,
                placeholder: input.labels.rejectReasonHint,
                optional: true,
              },
              run: reject,
            },
          ]
        : []),
      { id: "review", label: input.labels.review, run: () => input.review(environmentId, key) },
    ];
    return [
      ...lessons.map((lesson): NeedsYouDecision => {
        const key = `lesson:${lesson.number}`;
        return {
          key: `tare-learning:${environmentId}:${key}`,
          kind: "lesson",
          where: lesson.project || null,
          text: lesson.rule,
          raisedAt: "",
          actions: actions(
            key,
            input.labels.acceptLesson,
            () => input.acceptLesson(environmentId, lesson),
            () => input.rejectLesson(environmentId, lesson),
          ),
        };
      }),
      ...drafts.map((draft): NeedsYouDecision => {
        const key = `draft:${draft.name}`;
        return {
          key: `tare-learning:${environmentId}:${key}`,
          kind: "skill",
          where: null,
          text: draft.description === "" ? draft.name : `${draft.name}: ${draft.description}`,
          raisedAt: "",
          actions: actions(
            key,
            input.labels.acceptDraft,
            () => input.acceptDraft(environmentId, draft),
            () => input.rejectDraft(environmentId, draft),
          ),
        };
      }),
    ];
  }).pipe(Atom.withLabel("tare-learning:decisions"));
  return { id: "tare-learning:decisions", decisionsAtom };
}
