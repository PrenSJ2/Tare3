/**
 * tare's vault (`vault.py`): a git repository under `<home>/vault` that holds the only copy of
 * every shelved skill and agent. Its manifest is keyed by the name on disk, while people and the
 * graph use the name a file declares; `resolveName` is the one place the two are matched.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { decodeUtf8, parse as parseFrontmatter } from "./frontmatter.ts";
import { isRecord, jsonSortedIndented, parseJson, repr, splitSuffix, truthy } from "./python.ts";
import { exists, isSymlink, resolveLoose } from "./walk.ts";

export const KINDS = ["skills", "agents"] as const;
export type VaultKind = (typeof KINDS)[number];

export type Manifest = Readonly<Record<VaultKind, Readonly<Record<string, unknown>>>>;

/**
 * The manifest is the only index of what is shelved, so an unreadable one is an error and never
 * an empty vault. The message names the command that brings the last committed copy back.
 */
export class VaultManifestError extends Schema.TaggedError<VaultManifestError>()(
  "VaultManifestError",
  {
    manifestPath: Schema.String,
    vaultPath: Schema.String,
    problem: Schema.Literals(["unreadable", "corrupt", "invalid"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    const what = {
      unreadable: "could not be read",
      corrupt: "is corrupt",
      invalid: "is not a valid mapping",
    }[this.problem];
    return `vault manifest at ${this.manifestPath} ${what}; recover with: git -C ${this.vaultPath} checkout HEAD -- manifest.json`;
  }
}

/** `vault.is_initialized`: `.git` may be a file (a linked worktree), so it only has to exist. */
export const isInitialized = Effect.fn("TareCapabilities.vaultIsInitialized")(function* (
  home: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const exists = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  return (
    (yield* exists(path.join(home, "vault", ".git"))) &&
    (yield* exists(path.join(home, "vault", "manifest.json")))
  );
});

/** `vault.manifest`, whole: what a write puts back has to carry every key it did not change. */
const readManifestFile = Effect.fn("TareCapabilities.readVaultManifestFile")(function* (
  home: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const vaultPath = path.join(home, "vault");
  const manifestPath = path.join(vaultPath, "manifest.json");
  const bytes = yield* fs
    .readFile(manifestPath)
    .pipe(
      Effect.mapError(
        (cause) =>
          new VaultManifestError({ manifestPath, vaultPath, problem: "unreadable", cause }),
      ),
    );
  const data = parseJson(decodeUtf8(bytes));
  if (data === undefined) {
    return yield* new VaultManifestError({ manifestPath, vaultPath, problem: "corrupt" });
  }
  if (!isRecord(data) || !isRecord(data.skills) || !isRecord(data.agents)) {
    return yield* new VaultManifestError({ manifestPath, vaultPath, problem: "invalid" });
  }
  return { ...data, skills: data.skills, agents: data.agents };
});

/** `vault.manifest`. */
export const readManifest = (home: string) =>
  readManifestFile(home).pipe(
    Effect.map(({ skills, agents }) => ({ skills, agents }) satisfies Manifest),
  );

/** Whether a manifest entry is live again through a symlink back into skills or agents. */
export const isRestored = (entry: unknown) => isRecord(entry) && truthy(entry.restored);

/** `vault._manifest_source_path`: the file of a shelved entry that carries its frontmatter. */
export const sourcePath = (path: Path.Path, home: string, key: string, kind: VaultKind) =>
  kind === "skills"
    ? path.join(home, "vault", "skills", key, "SKILL.md")
    : path.join(home, "vault", "agents", `${key}.md`);

/** `vault._declared_name`: the shelved file's own `name`, or null when it has none to read. */
export const declaredName = Effect.fn("TareCapabilities.vaultDeclaredName")(function* (
  home: string,
  key: string,
  kind: VaultKind,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const bytes = yield* fs.readFile(sourcePath(path, home, key, kind)).pipe(Effect.option);
  if (bytes._tag === "None") return null;
  return parseFrontmatter(decodeUtf8(bytes.value)).frontmatter?.name || null;
});

/** `scan._vaulted_node_id`: the one rule for a shelved entry's node id. */
export const vaultedNodeId = Effect.fn("TareCapabilities.vaultedNodeId")(function* (
  home: string,
  key: string,
  kind: VaultKind,
) {
  const name = (yield* declaredName(home, key, kind)) ?? key;
  return `${kind === "skills" ? "skill" : "agent"}:${name}`;
});

/** Python's `LookupError`: a name that matches nothing in the vault, or more than one thing. */
export class VaultLookupError extends Schema.TaggedError<VaultLookupError>()("VaultLookupError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/** A vault change that was refused or did not finish: something in the way, git, or the disk. */
export class VaultWriteError extends Schema.TaggedError<VaultWriteError>()("VaultWriteError", {
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

const isVaultWriteError = Schema.is(VaultWriteError);

// The vault's commits never depend on the developer's own git identity being set.
const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "harness",
  GIT_AUTHOR_EMAIL: "harness@localhost",
  GIT_COMMITTER_NAME: "harness",
  GIT_COMMITTER_EMAIL: "harness@localhost",
};

const GIT_TIMEOUT = "30 seconds";

const vaultEntryPath = (path: Path.Path, home: string, key: string, kind: VaultKind) =>
  kind === "skills"
    ? path.join(home, "vault", "skills", key)
    : path.join(home, "vault", "agents", `${key}.md`);

const liveEntryPath = (path: Path.Path, home: string, key: string, kind: VaultKind) =>
  kind === "skills" ? path.join(home, "skills", key) : path.join(home, "agents", `${key}.md`);

const ioFailure = (detail: string) => (cause: unknown) => new VaultWriteError({ detail, cause });

const runGit = Effect.fn("TareCapabilities.vaultGit")(function* (
  cwd: string,
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const failed = ioFailure(`git ${args.join(" ")} could not be run in ${cwd}`);
  return yield* Effect.gen(function* () {
    const handle = yield* spawner.spawn(
      ChildProcess.make("git", [...args], {
        cwd,
        env: GIT_IDENTITY,
        extendEnv: true,
        stdin: "ignore",
        stdout: "ignore",
      }),
    );
    const [stderr, exitCode] = yield* Effect.all(
      [handle.stderr.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
      { concurrency: 2 },
    );
    return { exitCode: Number(exitCode), stderr: stderr.trim() };
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: GIT_TIMEOUT,
      orElse: () => Effect.fail(failed("timed out")),
    }),
    Effect.mapError((cause) => (isVaultWriteError(cause) ? cause : failed(cause))),
  );
});

/** `vault._git` with `check=True`: a git that failed quietly once left a vault nothing could read. */
const git = Effect.fn("TareCapabilities.vaultGitChecked")(function* (
  cwd: string,
  args: ReadonlyArray<string>,
) {
  const result = yield* runGit(cwd, args);
  if (result.exitCode !== 0) {
    return yield* new VaultWriteError({
      detail: `git ${args.join(" ")} failed in ${cwd} (exit ${result.exitCode}): ${result.stderr}`,
    });
  }
});

/** `vault._commit_if_changed`: `git commit` fails on a clean index, so look first. */
const commitAll = Effect.fn("TareCapabilities.vaultCommit")(function* (
  root: string,
  message: string,
) {
  yield* git(root, ["add", "-A"]);
  const staged = yield* runGit(root, ["diff", "--cached", "--quiet"]);
  if (staged.exitCode === 0) return;
  // A signing prompt would hang a commit nobody is watching.
  yield* git(root, ["-c", "commit.gpgsign=false", "commit", "-m", message]);
});

/** `shutil.move`: a rename, or across filesystems a copy and then the removal of what was copied. */
const move = Effect.fn("TareCapabilities.vaultMove")(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.rename(from, to).pipe(
    Effect.catch(() =>
      fs.copy(from, to).pipe(Effect.andThen(fs.remove(from, { recursive: true }))),
    ),
    Effect.mapError(ioFailure(`${from} could not be moved to ${to}`)),
  );
});

const writeManifest = Effect.fn("TareCapabilities.writeVaultManifest")(function* (
  home: string,
  data: Record<string, unknown>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(home, "vault", "manifest.json");
  yield* fs
    .writeFileString(file, `${jsonSortedIndented(data)}\n`)
    .pipe(Effect.mapError(ioFailure(`vault manifest at ${file} could not be written`)));
});

/**
 * `vault.ensure_vault`: finishes whatever is missing and redoes nothing. The folders come before
 * `git init`, so a `.git` that exists means the rest does too.
 */
export const ensureVault = Effect.fn("TareCapabilities.ensureVault")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(home, "vault");
  for (const kind of KINDS) {
    yield* fs
      .makeDirectory(path.join(root, kind), { recursive: true })
      .pipe(Effect.mapError(ioFailure(`the vault at ${root} could not be created`)));
  }
  if (!(yield* exists(path.join(root, ".git")))) yield* git(root, ["init"]);
  if (!(yield* exists(path.join(root, "manifest.json")))) {
    yield* writeManifest(home, { agents: {}, skills: {} });
    // Committed empty, so the recovery command in a manifest error has something to check out.
    yield* commitAll(root, "initialize vault");
  }
  return root;
});

/** `vault.resolve_name`: the manifest key for a name as written on disk or as the file declares. */
export const resolveName = Effect.fn("TareCapabilities.resolveVaultName")(function* (
  home: string,
  name: string,
  kind: VaultKind,
) {
  const entries = (yield* readManifest(home))[kind];
  const matches: string[] = [];
  for (const key of Object.keys(entries)) {
    if (key === name || (yield* declaredName(home, key, kind)) === name) matches.push(key);
  }
  if (matches.length > 1) {
    return yield* new VaultLookupError({
      detail: `${repr(name)} resolves to more than one vaulted ${kind} entry: [${matches.map(repr).join(", ")}]`,
    });
  }
  return matches[0] ?? null;
});

/** `vault.is_stashed`. True for a restored entry too, and for a name that matches several. */
export const isStashed = Effect.fn("TareCapabilities.isStashed")(function* (
  home: string,
  name: string,
  kind: VaultKind,
) {
  if (!(yield* isInitialized(home))) return false;
  return yield* resolveName(home, name, kind).pipe(
    Effect.map((key) => key !== null),
    Effect.catchTags({ VaultLookupError: () => Effect.succeed(true) }),
  );
});

/**
 * `vault.stash`: moves `source` into the vault and lists it. The manifest is read and checked
 * before anything moves, so a corrupt one fails with the capability still where it was.
 */
export const stash = Effect.fn("TareCapabilities.stash")(function* (
  home: string,
  source: string,
  kind: VaultKind,
) {
  const path = yield* Path.Path;
  if (!(yield* exists(source))) {
    return yield* new VaultWriteError({ detail: `${source} is not on disk` });
  }
  const root = yield* ensureVault(home);
  const data = yield* readManifestFile(home);
  const base = path.basename(source);
  const name = kind === "skills" ? base : splitSuffix(base).stem;
  const dest = vaultEntryPath(path, home, name, kind);
  if ((yield* exists(dest)) || (yield* isSymlink(dest))) {
    return yield* new VaultWriteError({
      detail: `vault already holds a ${kind} entry named ${repr(name)} at ${dest}`,
    });
  }
  yield* move(source, dest);
  // A stash that fails leaves the capability where it was and the manifest as it was. The Python
  // leaves it moved and reports the failure; one folder git cannot add (a repository with no
  // commit) then fails every later commit in the vault too.
  const putBack = move(dest, source).pipe(Effect.andThen(writeManifest(home, data)), Effect.ignore);
  yield* writeManifest(home, {
    ...data,
    [kind]: { ...data[kind], [name]: { restored: false } },
  }).pipe(
    Effect.andThen(commitAll(root, `stash ${kind}/${name}`)),
    Effect.tapError(() => putBack),
  );
  return dest;
});

const setRestored = Effect.fn("TareCapabilities.setVaultRestored")(function* (
  home: string,
  key: string,
  kind: VaultKind,
  restored: boolean,
) {
  const path = yield* Path.Path;
  const data = yield* readManifestFile(home);
  const entry = data[kind][key];
  if (isRecord(entry) && entry.restored === restored) return;
  yield* writeManifest(home, {
    ...data,
    [kind]: { ...data[kind], [key]: { ...(isRecord(entry) ? entry : {}), restored } },
  }).pipe(
    Effect.andThen(
      commitAll(path.join(home, "vault"), `${restored ? "restore" : "unrestore"} ${kind}/${key}`),
    ),
    // The manifest says what the last commit says, so the caller can undo its link too.
    Effect.tapError(() => writeManifest(home, data).pipe(Effect.ignore)),
  );
});

const requireKey = Effect.fn("TareCapabilities.requireVaultKey")(function* (
  home: string,
  name: string,
  kind: VaultKind,
) {
  const key = yield* resolveName(home, name, kind);
  if (key === null) {
    return yield* new VaultLookupError({
      detail: `${repr(name)} is not a vaulted ${kind} entry`,
    });
  }
  return key;
});

/**
 * `vault.restore`: links the vault copy back onto the load path; the copy stays in the vault.
 * Only an empty path, or a link that already points at this entry, is success: anything else
 * there is someone else's capability.
 */
export const restore = Effect.fn("TareCapabilities.restore")(function* (
  home: string,
  name: string,
  kind: VaultKind,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const key = yield* requireKey(home, name, kind);
  const source = vaultEntryPath(path, home, key, kind);
  const sourceResolved = yield* resolveLoose(source);
  const live = liveEntryPath(path, home, key, kind);
  if (yield* isSymlink(live)) {
    const target = yield* resolveLoose(live);
    if (target === null || target !== sourceResolved) {
      return yield* new VaultWriteError({
        detail: `${live} is already a symlink to ${target ?? "None"}, not the vault copy at ${sourceResolved ?? source}; refusing to report success over someone else's capability`,
      });
    }
  } else if (yield* exists(live)) {
    return yield* new VaultWriteError({
      detail: `${live} already exists and is not a symlink; refusing to overwrite it`,
    });
  } else {
    // The Python links blind; a link to nothing would be reported as a restored capability.
    if (!(yield* exists(source))) {
      return yield* new VaultWriteError({ detail: `the vault copy at ${source} is missing` });
    }
    const linkFailed = ioFailure(`${live} could not be linked to ${source}`);
    yield* fs
      .makeDirectory(path.dirname(live), { recursive: true })
      .pipe(Effect.andThen(fs.symlink(source, live)), Effect.mapError(linkFailed));
    // A restore that fails has not restored: the link made here goes with it.
    yield* setRestored(home, key, kind, true).pipe(
      Effect.tapError(() => fs.remove(live).pipe(Effect.ignore)),
    );
    return live;
  }
  yield* setRestored(home, key, kind, true);
  return live;
});

/**
 * `vault.unrestore`: removes the link `restore` made and nothing else. A file, or a link that
 * points elsewhere, was not made here and is left alone.
 */
export const unrestore = Effect.fn("TareCapabilities.unrestore")(function* (
  home: string,
  name: string,
  kind: VaultKind,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const key = yield* requireKey(home, name, kind);
  const source = vaultEntryPath(path, home, key, kind);
  const sourceResolved = yield* resolveLoose(source);
  const live = liveEntryPath(path, home, key, kind);
  if (yield* isSymlink(live)) {
    const target = yield* resolveLoose(live);
    if (target === null || target !== sourceResolved) {
      return yield* new VaultWriteError({
        detail: `${live} is a symlink to ${target ?? "None"}, not the vault copy at ${sourceResolved ?? source}; refusing to remove a link unrestore did not create`,
      });
    }
    yield* fs.remove(live).pipe(Effect.mapError(ioFailure(`${live} could not be removed`)));
    yield* setRestored(home, key, kind, false).pipe(
      Effect.tapError(() => fs.symlink(source, live).pipe(Effect.ignore)),
    );
    return;
  } else if (yield* exists(live)) {
    return yield* new VaultWriteError({
      detail: `${live} exists and is not a symlink; refusing to remove it`,
    });
  }
  yield* setRestored(home, key, kind, false);
});
