/**
 * Which repository a Tare3 project's memory is about. tare files a project's entries under its
 * main checkout's folder name and checks them against that repository's files, so a project, or a
 * conversation in one of its worktrees, has to be turned into a root and a name first.
 */
import type { ProjectId, TareMemoryList, TareMemoryStaleEntry } from "@t3tools/contracts";
import * as Coverage from "@t3tools/tare-library/coverage";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { rememberedWorktrees } from "./YouPass.ts";

// How stale the repositories' copies may be: when the Library is opened, and when nobody asks.
// The second is what first fills a project's folder, and what picks up a pull or the Python's
// writes, without any prompt waiting on it.
const REPO_SYNC_ON_READ_MS = 15_000;
const REPO_SYNC_IDLE_MS = 10 * 60_000;
// Naming a folder's repository asks git, once per project: long enough for a page's visits.
const ALIASES_FRESH_MS = 60_000;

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
    /**
     * The memory list as the Library shows it: each entry saying which repository folder also
     * holds it, and every project named as its repository (`projectAliases`), not as the worktree
     * a conversation happened to run in.
     */
    readonly withRepoFolders: (list: TareMemoryList) => Effect.Effect<TareMemoryList>;
    /**
     * The name memory is filed under for each folder name that stands for a known repository: a
     * project's own folder, and every worktree of it the app remembers, removed ones included.
     */
    readonly projectAliases: Effect.Effect<ReadonlyMap<string, string>>;
  }
>()("t3/tare/TareMemoryRoots") {}

const make = Effect.gen(function* () {
  const memory = yield* TareMemory.TareMemory;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const remembered = yield* rememberedWorktrees;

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

  let aliasesMemo: { readonly at: number; readonly found: ReadonlyMap<string, string> } | null =
    null;
  const projectAliases = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (aliasesMemo !== null && now - aliasesMemo.at < ALIASES_FRESH_MS) return aliasesMemo.found;
    const shells = yield* projects.listShells().pipe(Effect.orElseSucceed(() => []));
    const { worktrees, checkouts } = yield* remembered;
    // Each folder with the folder that stands for its repository.
    const placed = new Map<string, string>([...checkouts, ...worktrees]);
    for (const shell of shells) placed.set(shell.workspaceRoot, shell.workspaceRoot);
    const names = new Map(
      yield* Effect.forEach(
        [...new Set(placed.values())],
        Effect.fnUntraced(function* (folder) {
          const root = yield* memory.repoRoot(folder);
          const name = root === null ? path.basename(folder) : yield* memory.projectName(root);
          // Claude Code keeps its worktrees inside the checkout (`withoutNestedWorktree`).
          const nested = yield* fs
            .readDirectory(path.join(root ?? folder, ".claude", "worktrees"))
            .pipe(Effect.orElseSucceed(() => [] as string[]));
          return [folder, { name, nested }] as const;
        }),
        { concurrency: 4 },
      ),
    );
    const found = Coverage.projectAliases(
      [...placed].flatMap(([folder, home]) => {
        const project = names.get(home);
        return project === undefined
          ? []
          : [
              { folder: path.basename(folder), project: project.name },
              { folder: project.name, project: project.name },
              ...project.nested.map((worktree) => ({ folder: worktree, project: project.name })),
            ];
      }),
    );
    aliasesMemo = { at: now, found };
    return found;
  }).pipe(Effect.withSpan("TareMemoryRoots.projectAliases"));

  const withRepoFolders = Effect.fn("TareMemoryRoots.withRepoFolders")(function* (
    list: TareMemoryList,
  ) {
    yield* syncRepos(REPO_SYNC_ON_READ_MS);
    const kept = yield* memory.keptInRepos;
    // Only names are asked about, so a list that names no project costs no git call.
    const named = [...list.entries, ...list.proposals].some((item) => item.projects.length > 0);
    const aliases = named ? yield* projectAliases : new Map<string, string>();
    if (kept.size === 0 && aliases.size === 0) return list;
    const filed = <T extends { readonly projects: ReadonlyArray<string> }>(item: T): T => {
      const projects = Coverage.projectsFiledUnder(item.projects, aliases);
      return projects === item.projects ? item : { ...item, projects };
    };
    return {
      entries: list.entries.map((entry) => {
        const repoFolder = entry.kind === "finding" ? kept.get(entry.name) : undefined;
        return filed(repoFolder === undefined ? entry : { ...entry, repoFolder });
      }),
      proposals: list.proposals.map(filed),
    };
  });

  return TareMemoryRoots.of({ forProject, stale, syncRepos, withRepoFolders, projectAliases });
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
