import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import type * as GitVcsDriver from "./GitVcsDriver.ts";

export const WORKTREE_INCLUDE_FILE = ".worktreeinclude";

const MAX_INCLUDE_FILE_BYTES = 64 * 1024;
const MAX_PATTERNS = 200;
const MAX_LIST_BYTES = 1024 * 1024;
export const MAX_INCLUDED_ENTRIES = 1000;
export const MAX_INCLUDED_BYTES = 100 * 1024 * 1024;
const NAMED_IN_WARNING = 5;

export interface WorktreeIncludeResult {
  readonly copied: number;
  readonly warnings: ReadonlyArray<string>;
}

const NOTHING: WorktreeIncludeResult = { copied: 0, warnings: [] };

const escapesRepository = (pattern: string) => {
  const body = pattern.replace(/^!/, "").replaceAll("\\", "/");
  // A leading slash anchors to the repository root, as in .gitignore; a drive or a second slash
  // names a place on the machine.
  return (
    /^[A-Za-z]:\//.test(body) ||
    body.startsWith("//") ||
    body.split("/").some((segment) => segment === "..")
  );
};

/** The gitignore-style patterns of a `.worktreeinclude`, and the lines refused for leaving the repository. */
export function parseWorktreeInclude(content: string): {
  readonly patterns: ReadonlyArray<string>;
  readonly refused: ReadonlyArray<string>;
} {
  const patterns: string[] = [];
  const refused: string[] = [];
  for (const rawLine of content.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    // Git keeps a trailing space only when escaped; leading space is part of the pattern.
    const line = rawLine.replace(/(?<!\\)\s+$/, "");
    if (line.trim() === "" || line.startsWith("#")) continue;
    (escapesRepository(line) ? refused : patterns).push(line);
  }
  return { patterns, refused };
}

/** Whether a path Git listed is a plain repository-relative path outside `.git`. */
export function isContainedRelativePath(relativePath: string): boolean {
  if (relativePath === "" || relativePath.startsWith("/") || /^[A-Za-z]:/.test(relativePath)) {
    return false;
  }
  const segments = relativePath.split("/");
  return (
    !relativePath.includes("\\") &&
    segments[0]?.toLowerCase() !== ".git" &&
    segments.every((segment) => segment !== "" && segment !== "." && segment !== "..")
  );
}

const summarize = (paths: ReadonlyArray<string>) =>
  paths.length <= NAMED_IN_WARNING
    ? paths.join(", ")
    : `${paths.slice(0, NAMED_IN_WARNING).join(", ")} and ${paths.length - NAMED_IN_WARNING} more`;

const splitNul = (output: string) => output.split("\0").filter((entry) => entry !== "");

/**
 * Copies the ignored files that the repository's `.worktreeinclude` names from `repositoryRoot`
 * into a new worktree. Never fails and never overwrites: whatever it leaves out is a warning.
 */
export const copyWorktreeIncludedFiles = Effect.fn("copyWorktreeIncludedFiles")(function* (
  execute: GitVcsDriver.GitVcsDriver["Service"]["execute"],
  input: { readonly repositoryRoot: string; readonly worktreePath: string },
): Effect.fn.Return<WorktreeIncludeResult, never, FileSystem.FileSystem | Path.Path> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const includeFile = path.join(input.repositoryRoot, WORKTREE_INCLUDE_FILE);
  const info = yield* fileSystem.lstat(includeFile).pipe(Effect.orElseSucceed(() => null));
  if (info === null) return NOTHING;
  if (info.type !== "File" || Number(info.size) > MAX_INCLUDE_FILE_BYTES) {
    return {
      copied: 0,
      warnings: [
        `${WORKTREE_INCLUDE_FILE} was not used: it must be a regular file of at most ${MAX_INCLUDE_FILE_BYTES / 1024} KB`,
      ],
    };
  }

  return yield* Effect.gen(function* () {
    const warnings: string[] = [];
    const parsed = parseWorktreeInclude(yield* fileSystem.readFileString(includeFile));
    if (parsed.refused.length > 0) {
      warnings.push(
        `${WORKTREE_INCLUDE_FILE} lines that point outside the repository were skipped: ${summarize(parsed.refused)}`,
      );
    }
    if (parsed.patterns.length > MAX_PATTERNS) {
      warnings.push(
        `${WORKTREE_INCLUDE_FILE} has more than ${MAX_PATTERNS} patterns; the rest were skipped`,
      );
    }
    const patterns = parsed.patterns.slice(0, MAX_PATTERNS);
    if (!patterns.some((pattern) => !pattern.startsWith("!"))) return { copied: 0, warnings };

    // Untracked files that match the include patterns, by Git's own gitignore matching.
    const listed = yield* execute({
      operation: "GitVcsDriver.createWorktree.listIncluded",
      cwd: input.repositoryRoot,
      args: [
        "ls-files",
        "--others",
        "--ignored",
        "-z",
        ...patterns.map((pattern) => `--exclude=${pattern}`),
      ],
      maxOutputBytes: MAX_LIST_BYTES,
      appendTruncationMarker: true,
      stopAtOutputLimit: true,
    });
    const listedOutput = listed.stdoutTruncated
      ? listed.stdout.slice(0, listed.stdout.lastIndexOf("\0") + 1)
      : listed.stdout;
    const matched = splitNul(listedOutput).filter(isContainedRelativePath);
    if (matched.length === 0) return { copied: 0, warnings };

    // Only ignored files are copied: an untracked file that Git would show is the developer's work.
    const checked = yield* execute({
      operation: "GitVcsDriver.createWorktree.checkIncludedIgnored",
      cwd: input.repositoryRoot,
      args: ["check-ignore", "-z", "--stdin"],
      stdin: `${matched.join("\0")}\0`,
      allowNonZeroExit: true,
      maxOutputBytes: MAX_LIST_BYTES * 2,
    });
    const ignored = new Set(splitNul(checked.stdout));
    const notIgnored = matched.filter((entry) => !ignored.has(entry));
    if (notIgnored.length > 0) {
      warnings.push(`Not copied because Git does not ignore them: ${summarize(notIgnored)}`);
    }
    const candidates = matched.filter((entry) => ignored.has(entry));
    if (listed.stdoutTruncated || candidates.length > MAX_INCLUDED_ENTRIES) {
      warnings.push(
        `${WORKTREE_INCLUDE_FILE} matches more than ${MAX_INCLUDED_ENTRIES} files; only the first ${MAX_INCLUDED_ENTRIES} were considered`,
      );
    }

    const realRepository = yield* fileSystem.realPath(input.repositoryRoot);
    const realWorktree = yield* fileSystem.realPath(input.worktreePath);
    const inside = (root: string, target: string) => {
      const relative = path.relative(root, target);
      return relative === "" || (!path.isAbsolute(relative) && relative.split(/[\\/]/)[0] !== "..");
    };
    /** The real path of the deepest folder of `target` that exists. */
    const realExistingParent = (target: string): Effect.Effect<string> =>
      fileSystem
        .realPath(path.dirname(target))
        .pipe(
          Effect.catch(() =>
            path.dirname(target) === target
              ? Effect.succeed(target)
              : realExistingParent(path.dirname(target)),
          ),
        );

    let copied = 0;
    let copiedBytes = 0;
    const escaping: string[] = [];
    const failed: string[] = [];
    const overBudget: string[] = [];
    for (const relativePath of candidates.slice(0, MAX_INCLUDED_ENTRIES)) {
      const source = path.join(input.repositoryRoot, relativePath);
      const destination = path.join(input.worktreePath, relativePath);
      const outcome = yield* Effect.gen(function* () {
        // Resolving follows a link in any folder of the path, not only the file itself.
        const realSource = yield* fileSystem.realPath(source);
        if (!inside(realRepository, realSource)) return "escaping" as const;
        const sourceInfo = yield* fileSystem.stat(realSource);
        if (sourceInfo.type !== "File") return "failed" as const;
        // The worktree's own file wins, and an existing link there is never written through.
        if (yield* fileSystem.lstat(destination).pipe(Effect.isSuccess)) return "kept" as const;
        if (!inside(realWorktree, yield* realExistingParent(destination))) {
          return "escaping" as const;
        }
        const size = Number(sourceInfo.size);
        if (copiedBytes + size > MAX_INCLUDED_BYTES) return "overBudget" as const;
        yield* fileSystem.makeDirectory(path.dirname(destination), { recursive: true });
        yield* fileSystem.copyFile(realSource, destination);
        copiedBytes += size;
        return "copied" as const;
      }).pipe(Effect.orElseSucceed(() => "failed" as const));
      if (outcome === "copied") copied++;
      else if (outcome === "escaping") escaping.push(relativePath);
      else if (outcome === "failed") failed.push(relativePath);
      else if (outcome === "overBudget") overBudget.push(relativePath);
    }
    if (escaping.length > 0) {
      warnings.push(
        `Not copied because a link leads outside the repository or the worktree: ${summarize(escaping)}`,
      );
    }
    if (overBudget.length > 0) {
      warnings.push(
        `Not copied because ${WORKTREE_INCLUDE_FILE} files may total ${MAX_INCLUDED_BYTES / (1024 * 1024)} MB at most: ${summarize(overBudget)}`,
      );
    }
    if (failed.length > 0) warnings.push(`Could not be copied: ${summarize(failed)}`);
    return { copied, warnings };
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("could not copy the files .worktreeinclude names", {
        worktreePath: input.worktreePath,
        cause,
      }).pipe(
        Effect.as({
          copied: 0,
          warnings: [`${WORKTREE_INCLUDE_FILE} could not be applied`],
        }),
      ),
    ),
  );
});
