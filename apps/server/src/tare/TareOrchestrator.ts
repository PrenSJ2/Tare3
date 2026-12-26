/**
 * What a project's orchestrator keeps between conversations: its standing notes
 * (`orchestrator.note`) and the queue of issues ready for an agent (`refresh_ready`), both in the
 * Python's files under `<home>/tare/orchestrator`. The brief reads them at each message.
 */
import { type ProjectId } from "@t3tools/contracts/baseSchemas";
import { type IssueListEntry } from "@t3tools/contracts/issue";
import { isTareOrchestratorThread, TareLibraryError } from "@t3tools/contracts/tareLibrary";
import * as Format from "@t3tools/tare-library/format";
import {
  migrateLegacyNotes,
  NOTE_FOR_ALL,
  noteLine,
  parseReadyCache,
  READY_FRESH_SECONDS,
  READY_LABEL,
  type ReadyIssue,
} from "@t3tools/tare-library/orchestratorBrief";
import { pythonJsonIndent } from "@t3tools/tare-supervisor/python";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as IssueService from "../issue/IssueService.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as TareEngine from "./TareEngine.ts";
import * as TareMemoryRoots from "./TareMemoryRoots.ts";

/** `gh search issues --limit 50`: more than this is a backlog, not a queue. */
const READY_PER_PROJECT = 50;
/** A tag is a folder's name; the note's own text is cut, and its tag must not outgrow it. */
const TAG_MAX = 120;

export class TareOrchestrator extends Context.Service<
  TareOrchestrator,
  {
    /**
     * Keep a note for later conversations. It is tagged with `tag`, else with the project's name,
     * so that project's orchestrator sees it; `all` puts it in front of every orchestrator.
     */
    readonly note: (input: {
      readonly text: string;
      readonly tag?: string | undefined;
      readonly projectId?: ProjectId | undefined;
    }) => Effect.Effect<{ readonly tag: string }, TareLibraryError>;
    /** Read the ready queue again once it is stale, for the projects that have an orchestrator. */
    readonly refreshReadyQueue: Effect.Effect<void>;
  }
>()("t3/tare/TareOrchestrator") {}

const failed = (operation: string, detail: string) => (cause: unknown) =>
  new TareLibraryError({ operation, reason: "io", detail, cause });

/** What an issue in the queue is read from. */
type OpenIssue = Pick<
  IssueListEntry,
  "scope" | "key" | "displayKey" | "title" | "url" | "assignees"
>;

export const make = Effect.fn("TareOrchestrator.make")(function* (options: {
  readonly claudeHome: string;
  /** The name the brief knows a project by (its main repository's folder); null once it is gone. */
  readonly projectName: (projectId: ProjectId) => Effect.Effect<string | null>;
  /** The projects with an orchestrator conversation that is not settled. */
  readonly orchestratedProjects: Effect.Effect<ReadonlyArray<ProjectId>>;
  /** A project's open issues that carry the ready label; null when its tracker cannot be read. */
  readonly readyIssues: (projectId: ProjectId) => Effect.Effect<ReadonlyArray<OpenIssue> | null>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const stationDir = path.join(options.claudeHome, "tare", "orchestrator");
  const notesPath = path.join(stationDir, "notes.log");
  const legacyNotesPath = path.join(stationDir, "notes.md");
  const readyPath = path.join(stationDir, "ready.json");
  const noting = yield* Semaphore.make(1);
  /** Seconds since the epoch before which the queue is not looked at again. */
  let readyCheckedUntil = 0;

  const projectName = (projectId: ProjectId | undefined) =>
    projectId === undefined ? Effect.succeed(null) : options.projectName(projectId);

  const note: TareOrchestrator["Service"]["note"] = Effect.fn("TareOrchestrator.note")(
    function* (input) {
      const tag = input.tag?.trim() || (yield* projectName(input.projectId)) || "";
      if (tag === "" || tag.length > TAG_MAX || input.text.trim() === "") {
        return yield* new TareLibraryError({
          operation: "tareOrchestrator.note",
          reason: "invalid",
          detail:
            tag === ""
              ? `Say which project the note is for, or \`${NOTE_FOR_ALL}\` for every project.`
              : tag.length > TAG_MAX
                ? "That is not a project's folder name: it is too long."
                : "The note is empty.",
        });
      }
      const line = noteLine({
        day: Format.localDay(yield* Clock.currentTimeMillis),
        project: tag,
        text: input.text,
      });
      yield* Effect.gen(function* () {
        yield* fs.makeDirectory(stationDir, { recursive: true });
        // Notes from before they were a log, moved once as the Python moves them.
        if ((yield* fs.exists(legacyNotesPath)) && !(yield* fs.exists(notesPath))) {
          yield* fs.writeFileString(
            notesPath,
            migrateLegacyNotes(yield* fs.readFileString(legacyNotesPath)),
          );
          yield* fs.rename(legacyNotesPath, `${legacyNotesPath}.migrated`);
        }
        // One append: the Python locks the file, and a line this short lands whole beside it.
        yield* fs.writeFileString(notesPath, line, { flag: "a" });
      }).pipe(
        noting.withPermits(1),
        Effect.mapError(failed("tareOrchestrator.note", "The note could not be written.")),
      );
      return { tag };
    },
  );

  const readyFor = Effect.fn("TareOrchestrator.readyFor")(function* (
    projectId: ProjectId,
    known: ReadonlyArray<ReadyIssue>,
  ) {
    const project = yield* projectName(projectId);
    if (project === null) return [];
    const open = yield* options.readyIssues(projectId);
    // A tracker that is down says nothing: what was ready before it went stays in the queue.
    if (open === null) return known.filter((issue) => issue.project === project);
    return open
      .filter((issue) => issue.assignees.length === 0)
      .map((issue): ReadyIssue => ({
        project,
        repo: issue.scope,
        number: /^\d+$/.test(issue.key) ? Number(issue.key) : null,
        key: issue.displayKey,
        title: issue.title,
        url: issue.url,
      }));
  });

  const refreshReadyQueue = Effect.gen(function* () {
    const now = (yield* Clock.currentTimeMillis) / 1000;
    if (now < readyCheckedUntil) return;
    const cached = parseReadyCache(
      yield* fs.readFileString(readyPath).pipe(Effect.option, Effect.map(Option.getOrNull)),
    );
    // A time ahead of the clock is not a fresh read: it would never go stale.
    if (cached.at <= now && now - cached.at <= READY_FRESH_SECONDS) {
      readyCheckedUntil = cached.at + READY_FRESH_SECONDS;
      return;
    }
    // Asked once per interval whatever comes of it: a tracker that is down is not asked harder.
    readyCheckedUntil = now + READY_FRESH_SECONDS;
    const stations = new Set(yield* options.orchestratedProjects);
    if (stations.size === 0) return;
    const items = (yield* Effect.forEach(
      [...stations],
      (projectId) => readyFor(projectId, cached.items),
      { concurrency: 2 },
    )).flat();
    yield* fs.makeDirectory(stationDir, { recursive: true });
    const temporary = path.join(stationDir, "ready.tmp");
    yield* fs.writeFileString(temporary, pythonJsonIndent({ at: now, items }));
    yield* fs.rename(temporary, readyPath);
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("tare ready queue not refreshed", { cause })),
    Effect.withSpan("TareOrchestrator.refreshReadyQueue"),
  );

  return TareOrchestrator.of({ note, refreshReadyQueue });
});

export const layer = Layer.effect(
  TareOrchestrator,
  Effect.gen(function* () {
    const roots = yield* TareMemoryRoots.TareMemoryRoots;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const issues = yield* IssueService.IssueService;
    const service = yield* make({
      claudeHome: yield* TareEngine.tareHome,
      // As the brief names it, so a note and a ready issue reach the project they are for.
      projectName: (projectId) =>
        roots.forProject(projectId).pipe(Effect.map((project) => project.name)),
      // Unsettled only: the read stays small, and a settled orchestrator is not being asked.
      orchestratedProjects: projections
        .getShellSnapshot({ location: "active", unsettledOnly: true })
        .pipe(
          Effect.map(({ threads }) =>
            threads.filter(isTareOrchestratorThread).map((thread) => thread.projectId),
          ),
          Effect.orElseSucceed(() => []),
        ),
      readyIssues: (projectId) =>
        issues
          .list({ state: "open", projectId, labels: [READY_LABEL], limit: READY_PER_PROJECT })
          .pipe(
            Effect.map(({ entries }): ReadonlyArray<OpenIssue> | null => entries),
            Effect.orElseSucceed(() => null),
          ),
    });
    yield* (yield* Scheduler.Scheduler).register("tare-ready-queue", service.refreshReadyQueue);
    return service;
  }),
);
