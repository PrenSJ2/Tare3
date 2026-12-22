/**
 * Which repository a Tare3 project's memory is about. tare files a project's entries under its
 * main checkout's folder name and checks them against that repository's files, so a project, or a
 * conversation in one of its worktrees, has to be turned into a root and a name first.
 */
import type { ProjectId, TareMemoryList, TareMemoryStaleEntry } from "@t3tools/contracts";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";

// How stale the repositories' copies may be: when the Library is opened, and when nobody asks.
// The second is what first fills a project's folder, and what picks up a pull or the Python's
// writes, without any prompt waiting on it.
const REPO_SYNC_ON_READ_MS = 15_000;
const REPO_SYNC_IDLE_MS = 10 * 60_000;

export interface TareMemoryRoot {
  /** The repository's top folder; null when the project is not in one. */
  readonly root: string | null;
  /** The name its entries are filed under; null when the project is unknown. */
  readonly name: string | null;
}

export class TareMemoryRoots extends Context.Service<
  TareMemoryRoots,
  {
    /** `cwd` is a conversation's own folder (its worktree), when it has one. */
    readonly forProject: (
      projectId: ProjectId,
      cwd?: string | null,
    ) => Effect.Effect<TareMemoryRoot>;
    /** Live entries whose files have changed since they were saved, across every project. */
    readonly stale: Effect.Effect<ReadonlyArray<TareMemoryStaleEntry>>;
    /**
     * Bring every project's `.tare/memory` into step with the brain, unless that was done less
     * than `maxAgeMs` ago. Never on a prompt's path.
     */
    readonly syncRepos: (maxAgeMs?: number) => Effect.Effect<void>;
    /** The memory list, each entry saying which repository folder also holds it. */
    readonly withRepoFolders: (list: TareMemoryList) => Effect.Effect<TareMemoryList>;
  }
>()("t3/tare/TareMemoryRoots") {}

const make = Effect.gen(function* () {
  const memory = yield* TareMemory.TareMemory;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const path = yield* Path.Path;

  const forProject = Effect.fn("TareMemoryRoots.forProject")(function* (
    projectId: ProjectId,
    cwd?: string | null,
  ) {
    const project = yield* projects.getShell(projectId).pipe(
      Effect.map(Option.getOrNull),
      Effect.orElseSucceed(() => null),
    );
    if (project === null) return { root: null, name: null };
    const root = yield* memory.repoRoot(cwd ?? project.workspaceRoot);
    return {
      root,
      name: root === null ? path.basename(project.workspaceRoot) : yield* memory.projectName(root),
    };
  });

  const stale = Effect.gen(function* () {
    // Only a live entry saved for a project can go out of date. Without one, which is every
    // install that has not used memory, no project's repository is asked anything.
    const { findings, preferences } = yield* memory.entries;
    const checkable = [...findings, ...preferences].some(
      ({ item }) => item.scope === "project" && item.status !== "archived" && !item.supersededBy,
    );
    if (!checkable) return [];
    const shells = yield* projects.listShells().pipe(Effect.orElseSucceed(() => []));
    const roots = yield* Effect.forEach(
      [...new Set(shells.map((shell) => shell.workspaceRoot))],
      memory.repoRoot,
      { concurrency: 4 },
    );
    const found = yield* Effect.forEach(
      [...new Set(roots.filter((root) => root !== null))],
      Effect.fnUntraced(function* (root) {
        const project = yield* memory.projectName(root);
        const entries = yield* memory.stale({ root, project, live: true });
        return entries.map(({ name, kind, changed }) => ({ name, kind, project, changed }));
      }),
      { concurrency: 4 },
    );
    // Two checkouts of one repository are one project to tare, so an entry can come up twice.
    return [...new Map(found.flat().map((entry) => [entry.name, entry])).values()];
  }).pipe(Effect.withSpan("TareMemoryRoots.stale"));

  let syncedAt = Number.NEGATIVE_INFINITY;
  const syncRepos = Effect.fn("TareMemoryRoots.syncRepos")(function* (maxAgeMs = 0) {
    const now = yield* Clock.currentTimeMillis;
    if (now - syncedAt < maxAgeMs) return;
    syncedAt = now;
    const shells = yield* projects.listShells().pipe(Effect.orElseSucceed(() => []));
    yield* memory.syncRepos(shells.map((shell) => shell.workspaceRoot));
  });

  const withRepoFolders = Effect.fn("TareMemoryRoots.withRepoFolders")(function* (
    list: TareMemoryList,
  ) {
    yield* syncRepos(REPO_SYNC_ON_READ_MS);
    const kept = yield* memory.keptInRepos;
    if (kept.size === 0) return list;
    return {
      ...list,
      entries: list.entries.map((entry) => {
        const repoFolder = entry.kind === "finding" ? kept.get(entry.name) : undefined;
        return repoFolder === undefined ? entry : { ...entry, repoFolder };
      }),
    };
  });

  return TareMemoryRoots.of({ forProject, stale, syncRepos, withRepoFolders });
});

export const layer = Layer.effect(TareMemoryRoots, make);

/** Keeps the repositories' copies in step while nobody is looking: see `REPO_SYNC_IDLE_MS`. */
export const layerRepoSync = Layer.effectDiscard(
  Effect.gen(function* () {
    const roots = yield* TareMemoryRoots;
    yield* (yield* Scheduler.Scheduler).register(
      "tare-repo-memory",
      roots.syncRepos(REPO_SYNC_IDLE_MS),
    );
  }),
);
