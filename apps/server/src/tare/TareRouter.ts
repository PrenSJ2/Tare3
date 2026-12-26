/**
 * Where a prompt belongs and how its work is best done (`swarm route`). The projects are Tare3's
 * own. A rule decides when it can; otherwise one question goes to a model, and no answer means
 * "ambiguous" with the candidates. Routing starts nothing: it decides, and logs the decision.
 */
import * as NodeOS from "node:os";

import { type ProjectId } from "@t3tools/contracts/baseSchemas";
import { TareLibraryError } from "@t3tools/contracts/tareLibrary";
import * as Format from "@t3tools/tare-library/format";
import * as Injection from "@t3tools/tare-library/injection";
import {
  APPROACH_PROMPT_SIGNATURE,
  ROUTE_PROMPT_SIGNATURE,
} from "@t3tools/tare-library/promptSignatures";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import { approach, readApproach } from "@t3tools/tare-router/approach";
import { address, decide } from "@t3tools/tare-router/decide";
import { routedLine, type Route, type RouteKnowledge } from "@t3tools/tare-router/routeLog";
import { knownProjects, ordinaryIn, type RouterWorld } from "@t3tools/tare-router/rules";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as TareEngine from "./TareEngine.ts";
import * as TareModel from "./TareModel.ts";

/** `router._ordinary`'s list: one-word project names found here do not decide a route alone. */
const WORDS_FILE = "/usr/share/dict/words";
const TITLES_PER_PROJECT = 3;

export interface RoutedPrompt extends Route {
  /** The Tare3 project a `project` route names; null for a new, undecided or unknown folder. */
  readonly projectId: ProjectId | null;
  /** The Tare3 project at each candidate's path. */
  readonly candidateProjectIds: ReadonlyArray<ProjectId | null>;
}

export class TareRouter extends Context.Service<
  TareRouter,
  {
    /** `target` names the project outright, as a leading `@name` in the prompt does. */
    readonly route: (input: {
      readonly prompt: string;
      readonly target?: string | undefined;
    }) => Effect.Effect<RoutedPrompt, TareLibraryError>;
  }
>()("t3/tare/TareRouter") {}

const RouteAnswer = Schema.Struct({
  choice: Schema.String,
  project: Schema.optional(Schema.NullOr(Schema.String)),
  new_name: Schema.optional(Schema.NullOr(Schema.String)),
  candidates: Schema.optional(Schema.Array(Schema.String)),
  why: Schema.optional(Schema.NullOr(Schema.String)),
});

const ApproachAnswer = Schema.Struct({
  approach: Schema.String,
  learn: Schema.optional(Schema.Boolean),
  why: Schema.optional(Schema.NullOr(Schema.String)),
});

/** The rules read the model's answer as the text it wrote. */
const asWritten = <A>(answer: Option.Option<A>) =>
  Option.match(answer, { onNone: () => null, onSome: (value) => JSON.stringify(value) });

/** A project as the rules need it: its folder, and what its conversations say of it. */
interface RoutableProject {
  readonly id: ProjectId;
  readonly path: string;
  readonly liveSessions: number;
  /** Seconds since the epoch; 0 for a project never worked in. */
  readonly lastActive: number;
  readonly titles: ReadonlyArray<string>;
}

export const make = Effect.fn("TareRouter.make")(function* (options: {
  readonly claudeHome: string;
  /** `TARE_PROJECTS_ROOT`: the one folder that holds every project, when the developer has one. */
  readonly projectsRoot: string | null;
  /** Where Tare3 makes a new project when the developer keeps no such folder. */
  readonly newProjectsRoot: string;
  /** Tare3's projects, one for each folder. */
  readonly projects: Effect.Effect<ReadonlyArray<RoutableProject>, TareLibraryError>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const memory = yield* TareMemory.TareMemory;
  const model = yield* TareModel.TareModel;
  const random = yield* SecureRandom.SecureRandom;
  // tare's own folder, so a routing call never makes a repository look recently used.
  const stateDir = path.join(options.claudeHome, "swarm");
  const logPath = path.join(stateDir, "routes.jsonl");

  const ordinary = yield* Effect.cached(
    fs.readFileString(WORDS_FILE).pipe(
      Effect.map(ordinaryIn),
      Effect.orElseSucceed(() => ordinaryIn(null)),
    ),
  );

  const world = Effect.gen(function* () {
    const root = options.projectsRoot ?? options.newProjectsRoot;
    const entries = yield* fs.readDirectory(root).pipe(Effect.option);
    return {
      projectsRoot: root,
      rootEntries: Option.getOrElse(entries, () => []),
      // Tare3's own folder for new projects holds only those; work for no project stays unrouted.
      holdsProjects: options.projectsRoot !== null && Option.isSome(entries),
      home: NodeOS.homedir(),
      ordinary: yield* ordinary,
    } satisfies RouterWorld;
  });

  /** Saved knowledge that applies; it is attached to a route and never decides or blocks one. */
  const knowledge = Effect.fn("TareRouter.knowledge")(
    function* (prompt: string, project: string | null) {
      if (prompt === "") return [];
      const applied = yield* Injection.applicable({
        prompt,
        projects: project === null ? [] : [project],
        entries: yield* memory.entries,
        today: Format.formatDay(Format.localDay(yield* Clock.currentTimeMillis)),
        staleNote: (entry) => memory.staleNote({ ...entry, root: null }),
      });
      return applied.map(({ name, kind, text, reason, path: file }): RouteKnowledge => ({
        name,
        kind,
        text,
        reason,
        path: file,
      }));
    },
    Effect.catchCause(() => Effect.succeed<ReadonlyArray<RouteKnowledge>>([])),
  );

  const route: TareRouter["Service"]["route"] = Effect.fn("TareRouter.route")(function* (input) {
    const rows = yield* options.projects;
    const projectList = knownProjects(rows);
    const ids = new Map(rows.map((row) => [row.path, row.id]));
    const here = yield* world;
    const where = address(input.prompt, input.target, projectList, here);
    yield* fs.makeDirectory(stateDir, { recursive: true }).pipe(Effect.ignore);

    const step = decide({
      prompt: where.text,
      target: where.target,
      forced: where.forced,
      known: projectList,
      world: here,
    });
    const how = approach(where.text);
    // How, asked beside where: a second question that waits on nothing.
    const [decision, chosen] = yield* Effect.all(
      [
        "ask" in step
          ? model
              .ask({
                signature: ROUTE_PROMPT_SIGNATURE,
                prompt: step.ask,
                schema: RouteAnswer,
                cwd: stateDir,
                timeout: "60 seconds",
              })
              .pipe(Effect.map((answer) => step.answered(asWritten(answer))))
          : Effect.succeed(step),
        "ask" in how
          ? model
              .ask({
                signature: APPROACH_PROMPT_SIGNATURE,
                prompt: how.ask,
                schema: ApproachAnswer,
                cwd: stateDir,
                timeout: "45 seconds",
              })
              .pipe(Effect.map((answer) => readApproach(asWritten(answer))))
          : Effect.succeed(how),
      ],
      { concurrency: 2 },
    );
    const starts = decision.kind === "project" || decision.kind === "new";
    const made: Route = {
      ...decision,
      id: (yield* random.uuidV4()).replaceAll("-", "").slice(0, 12),
      at: Format.utcIsoSeconds(yield* Clock.currentTimeMillis),
      prompt: where.text,
      knowledge: yield* knowledge(where.text, decision.project),
      forced: where.forced,
      approach: starts ? chosen.approach : "",
      approach_why: starts ? chosen.why : "",
    };
    // One append, as the Python writes it: a line is whole or absent beside another writer.
    yield* fs.writeFileString(logPath, routedLine(made), { flag: "a" }).pipe(
      Effect.mapError(
        (cause) =>
          new TareLibraryError({
            operation: "tareRouter.route",
            reason: "io",
            detail: "The route could not be written to tare's route log.",
            cause,
          }),
      ),
    );
    const idAt = (folder: string | null) => (folder === null ? null : (ids.get(folder) ?? null));
    return {
      ...made,
      projectId: made.kind === "project" ? idAt(made.path) : null,
      candidateProjectIds: made.candidates.map((candidate) => idAt(candidate.path)),
    };
  });

  return TareRouter.of({ route });
});

/** Tare3's projects with their own conversations: no subagent's, no workflow step's. */
const projectRows = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  return Effect.gen(function* () {
    const shells = (yield* projects.listShells()).filter((shell) => shell.archivedAt == null);
    const own = (thread: ProjectionStore.ActiveThreadListEntry) =>
      thread.lineage.relationshipToParent !== "subagent" && thread.lineage.workflowStep !== true;
    const threads = (yield* projections.listActiveThreads()).filter(own);
    const live = (yield* projections.listActiveThreads(undefined, true)).filter(own);
    const seen = new Set<string>();
    return shells
      .filter((shell) => !seen.has(shell.workspaceRoot) && seen.add(shell.workspaceRoot))
      .map((shell): RoutableProject => {
        const mine = threads
          .filter((thread) => thread.projectId === shell.id)
          .toSorted(
            (a, b) => DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt),
          );
        const [newest] = mine;
        return {
          id: shell.id,
          path: shell.workspaceRoot,
          liveSessions: live.filter((thread) => thread.projectId === shell.id).length,
          lastActive: newest ? Math.floor(DateTime.toEpochMillis(newest.updatedAt) / 1000) : 0,
          titles: mine
            .map((thread) => thread.title)
            .filter(Boolean)
            .slice(0, TITLES_PER_PROJECT),
        };
      });
  }).pipe(
    Effect.mapError(
      (cause) =>
        new TareLibraryError({
          operation: "tareRouter.route",
          reason: "io",
          detail: "Tare3's projects could not be read.",
          cause,
        }),
    ),
  );
});

export const layer = Layer.effect(
  TareRouter,
  Effect.gen(function* () {
    const root = yield* Config.option(Config.NonEmptyString("TARE_PROJECTS_ROOT"));
    return yield* make({
      claudeHome: yield* TareEngine.tareHome,
      projectsRoot: Option.getOrNull(Option.filter(root, (value) => value.trim() !== "")),
      newProjectsRoot: (yield* ManagedProjectFolders.ManagedProjectFolders).namedProjectsRoot,
      projects: yield* projectRows,
    });
  }),
);
