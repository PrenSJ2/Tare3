// oxlint-disable effecttsgo/node-builtin-import -- reads only the first 64 KB of thousands of transcripts; a positioned node:fs read avoids materializing each file
/**
 * Which folder a transcript's usage ran in. A session file names its working folder near its
 * start and never changes it, so the folder is read once per file from the file's head, not per
 * record, and a linked git worktree is folded into the checkout it belongs to.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

/** Claude and Codex name the folder within the first 14 KB of every transcript sampled. */
/** The path operations used here, which both `node:path` and Effect's `Path` provide. */
export type FolderPaths = Pick<
  typeof NodePath,
  "dirname" | "join" | "resolve" | "relative" | "basename"
>;

const HEAD_BYTES = 64 * 1024;
// As few as the transcript reads: more would queue the server's other file work behind libuv's four threads.
const PROBE_CONCURRENCY = 2;
// A JSON string value: an escaped `\"cwd\":` inside a message's text never matches.
const CWD_FIELD = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/;

/** The first working folder a transcript head names, or null when it names none. */
export function sessionFolderFromHead(head: string): string | null {
  const literal = CWD_FIELD.exec(head)?.[1];
  if (literal === undefined) return null;
  try {
    const folder: unknown = JSON.parse(literal);
    return typeof folder === "string" && folder.trim() !== "" ? folder : null;
  } catch {
    return null;
  }
}

/** Undefined when the file could not be read, which is not the same as naming no folder. */
async function readSessionFolder(filePath: string): Promise<string | null | undefined> {
  let handle: NodeFSP.FileHandle | undefined;
  try {
    handle = await NodeFSP.open(filePath, "r");
    const buffer = Buffer.allocUnsafe(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
    return sessionFolderFromHead(buffer.toString("utf8", 0, bytesRead));
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * The main checkout's copy of `folder` when it sits in a linked git worktree, else null. A
 * worktree's `.git` is a file naming its git dir, whose `commondir` points at the shared one.
 */
export async function mainCheckoutFolder(
  folder: string,
  path: FolderPaths,
): Promise<string | null> {
  let dir = folder;
  for (;;) {
    const marker = path.join(dir, ".git");
    const stat = await NodeFSP.stat(marker).catch(() => null);
    if (stat?.isDirectory()) return null;
    if (stat?.isFile()) {
      try {
        const gitDir = /^gitdir:\s*(.+)$/m
          .exec(await NodeFSP.readFile(marker, "utf8"))?.[1]
          ?.trim();
        if (gitDir === undefined) return null;
        const resolvedGitDir = path.resolve(dir, gitDir);
        const common = (
          await NodeFSP.readFile(path.join(resolvedGitDir, "commondir"), "utf8")
        ).trim();
        const commonDir = path.resolve(resolvedGitDir, common);
        // A submodule also has a `.git` file, but no `commondir`; only `<main>/.git` is a checkout.
        if (path.basename(commonDir) !== ".git") return null;
        return path.join(path.dirname(commonDir), path.relative(dir, folder));
      } catch {
        return null;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Claude Code keeps its own worktrees inside the checkout, at `.claude/worktrees/<name>`. Named
 * by path because most are removed after their session, when git can no longer place them.
 */
const NESTED_WORKTREE = /^(.+)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+(?=[\\/]|$)/;

export function withoutNestedWorktree(folder: string): string {
  const match = NESTED_WORKTREE.exec(folder);
  return match === null ? folder : `${match[1]}${folder.slice(match[0].length)}`;
}

/** `folder`'s place under the root its nearest mapped ancestor (or itself) stands for, if any. */
export function underWorktree(
  folder: string,
  worktrees: ReadonlyMap<string, string>,
  path: FolderPaths,
): string | undefined {
  let dir = folder;
  for (;;) {
    const root = worktrees.get(dir);
    if (root !== undefined) return path.join(root, path.relative(dir, folder));
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Where the usage scan saves its `UsageFoldersSnapshot`, under the server's state folder. */
export const USAGE_FOLDERS_CACHE_FILE_NAME = "usage-folders-v1.json";

export interface UsageFoldersSnapshot {
  /** Transcript path to the folder its head names; null when it names none. */
  readonly files: Readonly<Record<string, string | null>>;
  /** Worktree folder to its main checkout, kept for worktrees that are since removed. */
  readonly checkouts: Readonly<Record<string, string>>;
}

export interface UsageFolders {
  /**
   * The folder to attribute each path's usage to; a path is absent when none is known. With
   * `probe` off nothing is read from disk, so only what earlier scans learned is answered.
   */
  readonly resolve: (input: {
    readonly paths: readonly string[];
    readonly probe: boolean;
    /** Worktrees the app made itself, to the project folder each belongs to. */
    readonly worktrees: ReadonlyMap<string, string>;
  }) => Promise<ReadonlyMap<string, string>>;
  /** What to save. Paths `retain` turns down are forgotten, so the record follows the scan cache. */
  readonly snapshot: (retain: (filePath: string) => boolean) => UsageFoldersSnapshot;
  /** True once since the last `snapshot` when something new was learned. */
  readonly takeDirty: () => boolean;
}

export function makeUsageFolders(
  path: FolderPaths = NodePath,
  saved?: UsageFoldersSnapshot,
): UsageFolders {
  const files = new Map<string, string | null>(Object.entries(saved?.files ?? {}));
  const checkouts = new Map<string, string>(Object.entries(saved?.checkouts ?? {}));
  // Folders looked up this run that are in no linked worktree; a removed one is asked again next run.
  const plain = new Set<string>();
  let dirty = false;

  const inBatches = async <T>(items: readonly T[], run: (item: T) => Promise<void>) => {
    for (let start = 0; start < items.length; start += PROBE_CONCURRENCY) {
      await Promise.all(items.slice(start, start + PROBE_CONCURRENCY).map(run));
    }
  };

  return {
    resolve: async ({ paths, probe, worktrees }) => {
      if (probe) {
        await inBatches(
          paths.filter((filePath) => !files.has(filePath)),
          async (filePath) => {
            const folder = await readSessionFolder(filePath);
            if (folder === undefined) return;
            files.set(filePath, folder);
            dirty = true;
          },
        );
      }
      const folders = new Set<string>();
      for (const filePath of paths) {
        const folder = files.get(filePath);
        if (typeof folder === "string") folders.add(folder);
      }
      const resolved = new Map<string, string>();
      const unknown: string[] = [];
      for (const folder of folders) {
        const outer = withoutNestedWorktree(folder);
        const known =
          underWorktree(folder, worktrees, path) ??
          checkouts.get(folder) ??
          (outer === folder ? undefined : outer);
        if (known !== undefined) resolved.set(folder, known);
        else if (plain.has(folder) || !probe) resolved.set(folder, folder);
        else unknown.push(folder);
      }
      await inBatches(unknown, async (folder) => {
        const main = await mainCheckoutFolder(folder, path);
        if (main === null) {
          plain.add(folder);
          resolved.set(folder, folder);
          return;
        }
        checkouts.set(folder, main);
        resolved.set(folder, main);
        dirty = true;
      });
      const byPath = new Map<string, string>();
      for (const filePath of paths) {
        const folder = files.get(filePath);
        if (typeof folder === "string") byPath.set(filePath, resolved.get(folder) ?? folder);
      }
      return byPath;
    },
    snapshot: (retain) => {
      for (const filePath of files.keys()) if (!retain(filePath)) files.delete(filePath);
      const used = new Set(files.values());
      for (const folder of checkouts.keys()) if (!used.has(folder)) checkouts.delete(folder);
      return { files: Object.fromEntries(files), checkouts: Object.fromEntries(checkouts) };
    },
    takeDirty: () => {
      const was = dirty;
      dirty = false;
      return was;
    },
  };
}
