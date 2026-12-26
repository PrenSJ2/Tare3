/**
 * Which repository a Tare3 project's memory is about. tare files a project's entries under its
 * main checkout's folder name and checks them against that repository's files, so a project, or a
 * conversation in one of its worktrees, has to be turned into a root and a name first.
 */
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { TareMemoryStaleEntry } from "@t3tools/contracts/tare/memory";
import type { TareMemoryList, TareProjectTitles } from "@t3tools/contracts/tareLibrary";
import * as HostProcess from "@t3tools/shared/HostProcess";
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
// Worktrees whose repository is gone answer nothing: a folder of them is not asked one by one.
const MANAGED_GIT_ASKS = 3;

interface ProjectNaming {
  readonly aliases: ReadonlyMap<string, string>;
  /** `Coverage.projectTitles`. */
  readonly titles: Readonly<Record<string, string>>;
}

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
     * holds it, every project named as its repository (`projectAliases`), not as the worktree a
     * conversation happened to run in, and the titles to show those names as.
     */
    readonly withRepoFolders: (list: TareMemoryList) => Effect.Effect<TareMemoryList>;
    /**
     * The name memory is filed under for each folder name that stands for a known repository: a
     * project's own folder, every worktree of it the app remembers or still has on disk, and a
     * folder above it that holds no other repository.
     */
    readonly projectAliases: Effect.Effect<ReadonlyMap<string, string>>;
    /** Adds `projectTitles` to a response that names projects, when any has a title to show. */
    readonly withProjectTitles: <T extends object>(
      response: T,
    ) => Effect.Effect<T & { readonly projectTitles?: TareProjectTitles }>;
  }
>()("t3/tare/TareMemoryRoots") {}

const make = Effect.gen(function* () {
  const memory = yield* TareMemory.TareMemory;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const remembered = yield* rememberedWorktrees;
  const home = yield* HostProcess.HomeDirectory;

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

  const hasGit = (folder: string) =>
    fs.exists(path.join(folder, ".git")).pipe(Effect.orElseSucceed(() => false));

  /** The folders between the developer's home and `root`; none when one of them is a repository. */
  const foldersAbove = Effect.fnUntraced(function* (root: string) {
    const above: string[] = [];
    for (
      let dir = path.dirname(root);
      dir.startsWith(`${home}${path.sep}`) && path.dirname(dir) !== dir;
      dir = path.dirname(dir)
    ) {
      if (yield* hasGit(dir)) return [];
      above.push(dir);
    }
    return above;
  });

  /**
   * The app's own worktree folders under `managed`, laid out `<repository folder>/<worktree>`,
   * each with its repository's name. The app's record of them goes with their threads, and a
   * worktree made for anything else was never in it. One folder's worktrees share a repository,
   * so git is asked about one of them; when none answers, the folder's own name is the project.
   */
  const managedWorktrees = Effect.fnUntraced(function* (managed: string) {
    const list = (folder: string) =>
      fs.readDirectory(folder).pipe(
        Effect.map((names) => names.filter((name) => !name.startsWith("."))),
        Effect.orElseSucceed(() => [] as string[]),
      );
    const found = yield* Effect.forEach(
      yield* list(managed),
      Effect.fnUntraced(function* (repository) {
        const folder = path.join(managed, repository);
        const worktrees = yield* list(folder);
        let project = repository;
        let asked = 0;
        for (const worktree of worktrees) {
          if (asked >= MANAGED_GIT_ASKS) break;
          if (!(yield* hasGit(path.join(folder, worktree)))) continue;
          asked += 1;
          const root = yield* memory.repoRoot(path.join(folder, worktree));
          if (root === null) continue;
          project = yield* memory.projectName(root);
          break;
        }
        return worktrees.map((worktree) => ({ folder: worktree, project }));
      }),
      { concurrency: 4 },
    );
    return found.flat();
  });

  let namingMemo: { readonly at: number; readonly found: ProjectNaming } | null = null;
  const naming = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (namingMemo !== null && now - namingMemo.at < ALIASES_FRESH_MS) return namingMemo.found;
    const shells = yield* projects.listShells().pipe(Effect.orElseSucceed(() => []));
    const live = shells.filter((shell) => !shell.archivedAt);
    const liveRoots = new Set(live.map((shell) => shell.workspaceRoot));
    const shellRoots = new Set(shells.map((shell) => shell.workspaceRoot));
    const { worktrees, checkouts, managedRoots } = yield* remembered;
    // Each folder with the folder that stands for its repository.
    const placed = new Map<string, string>([...checkouts, ...worktrees]);
    for (const shell of shells) placed.set(shell.workspaceRoot, shell.workspaceRoot);
    const homes = new Map(
      yield* Effect.forEach(
        [...new Set(placed.values())],
        Effect.fnUntraced(function* (folder) {
          const root = yield* memory.repoRoot(folder);
          const name = root === null ? path.basename(folder) : yield* memory.projectName(root);
          // Claude Code keeps its worktrees inside the checkout (`withoutNestedWorktree`).
          const nested = yield* fs
            .readDirectory(path.join(root ?? folder, ".claude", "worktrees"))
            .pipe(Effect.orElseSucceed(() => [] as string[]));
          return [folder, { root, name, nested }] as const;
        }),
        { concurrency: 4 },
      ),
    );

    // An archived project's repository is not one a stray session is taken to be about.
    const repositories = new Map<string, string>();
    for (const [folder, { root, name }] of homes) {
      if (root !== null && (liveRoots.has(folder) || !shellRoots.has(folder))) {
        repositories.set(root, name);
      }
    }
    const above = Coverage.soleRepositoryAbove(
      yield* Effect.forEach(
        [...repositories],
        Effect.fnUntraced(function* ([root, project]) {
          return { root, project, above: yield* foldersAbove(root) };
        }),
        { concurrency: 4 },
      ),
    );
    // A folder that is no repository and no project of its own is named as the one beneath it.
    const nameOf = (home: string) => {
      const found = homes.get(home);
      if (found === undefined) return undefined;
      return found.root === null && !liveRoots.has(home)
        ? (above.get(home) ?? found.name)
        : found.name;
    };

    const aliases = Coverage.projectAliases([
      ...[...placed].flatMap(([folder, home]) => {
        const project = nameOf(home);
        return project === undefined
          ? []
          : [
              { folder: path.basename(folder), project },
              { folder: project, project },
              ...(homes.get(home)?.nested ?? []).map((worktree) => ({ folder: worktree, project })),
            ];
      }),
      ...[...above].map(([folder, project]) => ({ folder: path.basename(folder), project })),
      ...(yield* Effect.forEach(managedRoots, managedWorktrees, { concurrency: 2 })).flat(),
    ]);
    const titles = Coverage.projectTitles(
      live.flatMap((shell) => {
        const home = homes.get(shell.workspaceRoot);
        if (home === undefined) return [];
        // A subfolder's or a worktree's default title names that folder, not the repository.
        const named =
          shell.hasCustomTitle === true || home.root === null || home.root === shell.workspaceRoot;
        return [{ project: home.name, title: named ? shell.title : home.name }];
      }),
    );
    const found = { aliases, titles };
    namingMemo = { at: now, found };
    return found;
  }).pipe(Effect.withSpan("TareMemoryRoots.naming"));

  const projectAliases = Effect.map(naming, ({ aliases }) => aliases);

  const withProjectTitles = Effect.fn("TareMemoryRoots.withProjectTitles")(function* <
    T extends object,
  >(response: T) {
    const { titles } = yield* naming;
    return Object.keys(titles).length === 0 ? response : { ...response, projectTitles: titles };
  });

  const withRepoFolders = Effect.fn("TareMemoryRoots.withRepoFolders")(function* (
    list: TareMemoryList,
  ) {
    yield* syncRepos(REPO_SYNC_ON_READ_MS);
    const kept = yield* memory.keptInRepos;
    // Only names are asked about, so a list that names no project costs no git call.
    const named = [...list.entries, ...list.proposals].some((item) => item.projects.length > 0);
    const aliases = named ? yield* projectAliases : new Map<string, string>();
    const filed = <T extends { readonly projects: ReadonlyArray<string> }>(item: T): T => {
      const projects = Coverage.projectsFiledUnder(item.projects, aliases);
      return projects === item.projects ? item : { ...item, projects };
    };
    const folded =
      kept.size === 0 && aliases.size === 0
        ? list
        : {
            entries: list.entries.map((entry) => {
              const repoFolder = entry.kind === "finding" ? kept.get(entry.name) : undefined;
              return filed(repoFolder === undefined ? entry : { ...entry, repoFolder });
            }),
            proposals: list.proposals.map(filed),
          };
    return named ? yield* withProjectTitles(folded) : folded;
  });

  return TareMemoryRoots.of({
    forProject,
    stale,
    syncRepos,
    withRepoFolders,
    projectAliases,
    withProjectTitles,
  });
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
