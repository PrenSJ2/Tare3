/**
 * Which repository a Tare3 project's memory is about. tare files a project's entries under its
 * main checkout's folder name and checks them against that repository's files, so a project, or a
 * conversation in one of its worktrees, has to be turned into a root and a name first.
 */
import type { ProjectId, TareMemoryStaleEntry } from "@t3tools/contracts";
import * as TareMemory from "@t3tools/tare-library/TareMemory";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";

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

  return TareMemoryRoots.of({ forProject, stale });
});

export const layer = Layer.effect(TareMemoryRoots, make);
