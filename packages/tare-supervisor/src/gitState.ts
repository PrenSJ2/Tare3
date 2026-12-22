/**
 * The repository as the reviewer reads it (`supervisor.git_state`), built from git output the
 * caller supplies: each value is one command's stdout, stripped, and empty when it failed.
 */
import { head, tail } from "./python.ts";

/** The commands `repositoryState` is built from, run in the repository. */
export const REPOSITORY_GIT = {
  branch: ["rev-parse", "--abbrev-ref", "HEAD"],
  status: ["status", "--short"],
  diffStat: ["diff", "--stat", "HEAD"],
  log: ["log", "--oneline", "-5"],
} as const;

/** The commands for each repository directly inside a workspace folder. */
export const WORKSPACE_GIT = {
  branch: ["rev-parse", "--abbrev-ref", "HEAD"],
  status: ["status", "--short"],
  lastCommitTime: ["log", "-1", "--format=%ct"],
  log: ["log", "--oneline", "-3"],
} as const;

export const PROTECTED_BRANCHES = ["main", "master", "prod", "production", "release"];

const WORKSPACE_SHOWN = 8;
const WORKSPACE_RECENT_SECONDS = 24 * 3600;

export type RepositoryGit = Readonly<Record<keyof typeof REPOSITORY_GIT, string>>;

export interface WorkspaceTree extends Readonly<Record<keyof typeof WORKSPACE_GIT, string>> {
  /** The repository's folder name. */
  readonly name: string;
}

export function repositoryState(git: RepositoryGit): string {
  const diffStat = tail(git.diffStat, 2000);
  return (
    `branch: ${git.branch || "?"}\n\nstatus:\n${head(git.status, 3000) || "(clean)"}\n\n` +
    (diffStat ? `uncommitted diff:\n${diffStat}\n\n` : "") +
    `recent commits:\n${git.log}`
  );
}

/**
 * A folder that is not a repository and holds several (a clone with a worktree per change beside
 * it). `trees` are its repositories in name order.
 */
export function workspaceState(trees: ReadonlyArray<WorkspaceTree>, nowSeconds: number): string {
  const cutoff = nowSeconds - WORKSPACE_RECENT_SECONDS;
  const committed = (tree: WorkspaceTree) =>
    /^\d+$/.test(tree.lastCommitTime) ? Number(tree.lastCommitTime) : 0;
  const active = trees
    .filter((tree) => tree.status || committed(tree) >= cutoff)
    .toSorted(
      (a, b) =>
        Number(Boolean(b.status)) - Number(Boolean(a.status)) || committed(b) - committed(a),
    );
  const lines = [
    `This folder is a workspace, not a repository: it holds ${trees.length} repositories or ` +
      "worktrees. Work belongs in one of them, on its own branch -- never as edits made directly " +
      `on ${PROTECTED_BRANCHES.join(", ")}.`,
    "",
  ];
  if (active.length === 0) lines.push("None has uncommitted changes or a commit in the last day.");
  for (const tree of active.slice(0, WORKSPACE_SHOWN)) {
    const branch = tree.branch || "?";
    const flag =
      PROTECTED_BRANCHES.includes(branch) && tree.status
        ? "  <-- UNCOMMITTED EDITS ON A PROTECTED BRANCH"
        : "";
    lines.push(
      `### ${tree.name} -- branch: ${branch}${flag}`,
      `status:\n${head(tree.status, 1200) || "(clean)"}`,
      `recent commits:\n${tree.log}`,
      "",
    );
  }
  if (active.length > WORKSPACE_SHOWN) {
    lines.push(
      `...and ${active.length - WORKSPACE_SHOWN} more with recent work: ${active
        .slice(WORKSPACE_SHOWN, WORKSPACE_SHOWN + 20)
        .map((tree) => tree.name)
        .join(", ")}`,
    );
  }
  return lines.join("\n").trimEnd();
}
