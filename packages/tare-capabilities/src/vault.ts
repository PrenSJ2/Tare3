/** Reading tare's vault (`vault.py`): what is shelved, and under which name. Nothing here writes. */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { decodeUtf8, parse as parseFrontmatter } from "./frontmatter.ts";
import { isRecord, parseJson, truthy } from "./python.ts";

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

/** `vault.manifest`. */
export const readManifest = Effect.fn("TareCapabilities.readVaultManifest")(function* (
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
  return { skills: data.skills, agents: data.agents } satisfies Manifest;
});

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
