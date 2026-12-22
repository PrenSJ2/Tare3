/**
 * The filesystem as `nodes` rows (`scan.py`): user skills, agents, plugin skills and what the
 * vault holds. Each scanner reads everything first and then writes in one transaction, so a
 * corrupt vault manifest or an unreadable folder stops it before a row is deleted.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { decodeUtf8, estTokens, type Frontmatter, parse } from "./frontmatter.ts";
import { compareParts, isRecord, parseJson, repr, truthy } from "./python.ts";
import * as Store from "./store.ts";
import * as Vault from "./vault.ts";

type NodeKind = "skill" | "agent";
type Origin = "user-authored" | "plugin" | "external-tool";
type NodeState = "live" | "vaulted" | "plugin-disabled";

/** What one entry on disk says about itself, before its id is checked against its siblings'. */
interface Found {
  readonly id: string;
  readonly name: string;
  readonly origin: Origin;
  readonly descRaw: string;
  readonly estTokens: number;
  /** The file could not be read as a capability, so what tagging derived from it is stale. */
  readonly clearDerived: boolean;
  readonly parseError: string | null;
  readonly providerPlugin?: string;
  readonly marketplace?: string;
}

interface NodeRow extends Found {
  readonly kind: NodeKind;
  readonly path: string;
  readonly state: NodeState;
}

/** A folder tare scans exists and could not be listed. Pruning on an empty listing would drop every row it owns. */
export class CapabilityScanError extends Schema.TaggedError<CapabilityScanError>()(
  "CapabilityScanError",
  {
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `tare could not list ${this.path}.`;
  }
}

const MAX_SYMLINK_HOPS = 40;

const OS_ERRORS: Record<string, string> = {
  ENOENT: "[Errno 2] No such file or directory",
  EACCES: "[Errno 13] Permission denied",
  ENOTDIR: "[Errno 20] Not a directory",
  EISDIR: "[Errno 21] Is a directory",
};

/** Python's `str(OSError)` for the failures a read meets, so `parse_error` reads the same. */
const osErrorText = (error: PlatformError.PlatformError, file: string) => {
  const code =
    error.cause instanceof Error && "code" in error.cause ? String(error.cause.code) : "";
  return `${OS_ERRORS[code] ?? (code || error.reason._tag)}: ${repr(file)}`;
};

/** `Path.stem` and `Path.suffix`: a leading or trailing dot is not a suffix. */
const splitSuffix = (name: string) => {
  const at = name.lastIndexOf(".");
  return at > 0 && at < name.length - 1
    ? { stem: name.slice(0, at), suffix: name.slice(at) }
    : { stem: name, suffix: "" };
};

const isWithin = (path: Path.Path, target: string, root: string) =>
  target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/**
 * `Path.resolve(strict=False)`: every link followed the way the kernel does, and the part of the
 * path that is not there kept as written, so a link whose target was removed still says where it
 * pointed. Null for a loop. `FileSystem.realPath` cannot do this: it fails on a missing target.
 */
const resolveLoose = Effect.fn("TareCapabilities.resolveLoose")(function* (start: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const absolute = path.resolve(start);
  let current = path.parse(absolute).root;
  const pending = absolute.slice(current.length).split(path.sep).toReversed();
  let hops = 0;
  while (pending.length > 0) {
    const part = pending.pop()!;
    if (part === "" || part === ".") continue;
    if (part === "..") {
      current = path.dirname(current);
      continue;
    }
    const next = path.join(current, part);
    const link = yield* fs.readLink(next).pipe(Effect.option);
    if (link._tag === "None") {
      current = next;
      continue;
    }
    hops += 1;
    if (hops > MAX_SYMLINK_HOPS) return null;
    const targetRoot = path.isAbsolute(link.value) ? path.parse(link.value).root : "";
    if (targetRoot) current = targetRoot;
    pending.push(...link.value.slice(targetRoot.length).split(path.sep).toReversed());
  }
  return current;
});

interface Loaded {
  readonly frontmatter: Frontmatter | null;
  readonly tokens: number;
  readonly error: string | null;
  readonly missing: boolean;
}

/**
 * `scan._load`. The token cost is the listing Claude Code loads on every turn, the name and
 * description, and never the body; without frontmatter it is the file's name.
 */
const load = Effect.fn("TareCapabilities.loadCapabilityFile")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const read = yield* fs.readFile(file).pipe(Effect.result);
  if (Result.isFailure(read)) {
    return {
      frontmatter: null,
      tokens: 0,
      error: `could not read: ${osErrorText(read.failure, file)}`,
      missing: read.failure.reason._tag === "NotFound",
    } satisfies Loaded;
  }
  const { frontmatter, error } = parse(decodeUtf8(read.success));
  const listed = frontmatter
    ? `${frontmatter.name}: ${frontmatter.description}`
    : path.basename(file);
  return { frontmatter, tokens: estTokens(listed), error, missing: false } satisfies Loaded;
});

const found = (loaded: Loaded, prefix: NodeKind, fallback: string, origin: Origin): Found => {
  const name = loaded.frontmatter?.name || fallback;
  return {
    id: `${prefix}:${name}`,
    name,
    origin,
    descRaw: loaded.frontmatter?.description ?? "",
    estTokens: loaded.tokens,
    clearDerived: loaded.frontmatter === null,
    parseError: loaded.error,
  };
};

const unresolvable = (prefix: NodeKind, name: string): Found => ({
  id: `${prefix}:${name}`,
  name,
  origin: "external-tool",
  descRaw: "",
  estTokens: 0,
  clearDerived: true,
  parseError: "broken symlink (resolution failed)",
});

const dangling = (info: Found): Found => ({
  ...info,
  clearDerived: true,
  descRaw: "",
  estTokens: 0,
  parseError: "dangling symlink",
});

const exists = (file: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.exists(file)),
    Effect.orElseSucceed(() => false),
  );

const typeOf = (file: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.stat(file)),
    Effect.map((info) => info.type),
    Effect.orElseSucceed(() => null),
  );

const isSymlink = (file: string) =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => fs.readLink(file)),
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

/** The entries of a folder tare scans, sorted; none when the folder is not there. */
const listFolder = Effect.fn("TareCapabilities.listFolder")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  if ((yield* typeOf(folder)) !== "Directory") return [];
  const names = yield* fs
    .readDirectory(folder)
    .pipe(Effect.mapError((cause) => new CapabilityScanError({ path: folder, cause })));
  return names.toSorted();
});

interface Roots {
  readonly cache: string | null;
  readonly vault: string | null;
}

const resolveRoots = Effect.fn("TareCapabilities.resolveRoots")(function* (home: string) {
  const path = yield* Path.Path;
  return {
    cache: yield* resolveLoose(path.join(home, "plugins", "cache")),
    vault: yield* resolveLoose(path.join(home, "vault")),
  } satisfies Roots;
});

/**
 * A link in `skills/` that resolves into the plugin cache is a promoted plugin skill: it keeps
 * the plugin's id, `skill:<plugin>@<marketplace>:<relpath>`, so its usage history follows it.
 */
const promotedSkill = (
  path: Path.Path,
  loaded: Loaded,
  linkName: string,
  resolved: string,
  cacheRoot: string,
): Found => {
  const parts = resolved === cacheRoot ? [] : path.relative(cacheRoot, resolved).split(path.sep);
  const base = found(loaded, "skill", linkName, "external-tool");
  if (parts.length < 5 || parts[3] !== "skills") {
    const note =
      "symlink resolves into plugins cache but path does not match <marketplace>/<plugin>/<version>/skills/<relpath>";
    return { ...base, parseError: base.parseError ? `${base.parseError}; ${note}` : note };
  }
  const [marketplace = "", plugin = ""] = parts;
  return {
    ...base,
    id: `skill:${plugin}@${marketplace}:${parts.slice(4).join("/")}`,
    origin: "user-authored",
    providerPlugin: plugin,
    marketplace,
  };
};

/**
 * `scan._classify_skill_symlink`: by where the link resolves first, and whether anything is
 * there second, so a promoted or restored skill whose target was removed keeps its id.
 */
const classifySkillLink = Effect.fn("TareCapabilities.classifySkillLink")(function* (
  entry: string,
  name: string,
  roots: Roots,
) {
  const path = yield* Path.Path;
  const resolved = yield* resolveLoose(entry);
  if (resolved === null) return unresolvable("skill", name);
  const loaded = yield* load(path.join(resolved, "SKILL.md"));
  const info =
    roots.cache !== null && isWithin(path, resolved, roots.cache)
      ? promotedSkill(path, loaded, name, resolved, roots.cache)
      : found(
          loaded,
          "skill",
          name,
          roots.vault !== null && isWithin(path, resolved, roots.vault)
            ? "user-authored"
            : "external-tool",
        );
  return (yield* exists(resolved)) ? info : dangling(info);
});

/** `scan._classify_agent_symlink`: as for a skill, without the promoted case. */
const classifyAgentLink = Effect.fn("TareCapabilities.classifyAgentLink")(function* (
  entry: string,
  stem: string,
  roots: Roots,
) {
  const path = yield* Path.Path;
  const resolved = yield* resolveLoose(entry);
  if (resolved === null) return unresolvable("agent", stem);
  const origin =
    roots.vault !== null && isWithin(path, resolved, roots.vault)
      ? "user-authored"
      : "external-tool";
  const info = found(yield* load(resolved), "agent", stem, origin);
  return (yield* exists(resolved)) ? info : dangling(info);
});

/**
 * `scan._assign_id`: the declared name's id, else the filesystem name's, else that with `~2`,
 * `~3`. Two entries declaring one name both stay in the graph, the second with a note.
 */
const assignId = (info: Found, fallbackId: string, used: Set<string>): Found => {
  if (!used.has(info.id)) {
    used.add(info.id);
    return info;
  }
  let id = fallbackId;
  for (let n = 2; used.has(id); n++) id = `${fallbackId}~${n}`;
  used.add(id);
  const note = `duplicate name ${repr(info.name)}; disambiguated from ${repr(info.id)}`;
  return { ...info, id, parseError: info.parseError ? `${info.parseError}; ${note}` : note };
};

/** `scan._protected_ids`: shelved entries, read from the manifest and never from `nodes.state`. */
const protectedIds = Effect.fn("TareCapabilities.protectedIds")(function* (
  home: string,
  kind: Vault.VaultKind,
) {
  const ids = new Set<string>();
  if (!(yield* Vault.isInitialized(home))) return ids;
  const manifest = yield* Vault.readManifest(home);
  for (const [key, entry] of Object.entries(manifest[kind])) {
    if (!Vault.isRestored(entry)) ids.add(yield* Vault.vaultedNodeId(home, key, kind));
  }
  return ids;
});

const TAG_OWNED = ["purpose_line", "when_to_use", "tags", "tag_source", "content_hash"];
const SCAN_OWNED = [
  "id",
  "kind",
  "name",
  "path",
  "origin",
  "state",
  "provider_plugin",
  "marketplace",
  "desc_raw",
  "est_tokens",
  "parse_error",
];

const upsertSql = (columns: ReadonlyArray<string>) =>
  `INSERT INTO nodes (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")}) ` +
  `ON CONFLICT(id) DO UPDATE SET ${columns
    .filter((column) => column !== "id")
    .map((column) => `${column}=excluded.${column}`)
    .join(", ")}`;

/**
 * `scan._upsert`. What tagging wrote is left alone unless the file behind the node is gone or
 * unreadable; then it is blanked, or the node would keep describing content nobody can see.
 */
function upsert(db: Store.Store, rows: ReadonlyArray<NodeRow>) {
  const keep = db.prepare(upsertSql(SCAN_OWNED));
  const clear = db.prepare(upsertSql([...SCAN_OWNED, ...TAG_OWNED]));
  for (const row of rows) {
    const values = [
      row.id,
      row.kind,
      row.name,
      row.path,
      row.origin,
      row.state,
      row.providerPlugin ?? null,
      row.marketplace ?? null,
      row.descRaw,
      row.estTokens,
      row.parseError,
    ];
    if (row.clearDerived) clear.run(...values, "", "", "", null, null);
    else keep.run(...values);
  }
}

/** `scan._prune`: scoped by kind, origin and state only, never by what an id looks like. */
function prune(
  db: Store.Store,
  scope: {
    readonly kind: NodeKind;
    readonly origin: Origin;
    readonly keep: ReadonlySet<string>;
    readonly state?: NodeState;
    readonly excludeState?: NodeState;
  },
) {
  let query = "SELECT id FROM nodes WHERE kind = ? AND origin = ?";
  const params: string[] = [scope.kind, scope.origin];
  if (scope.state) {
    query += " AND state = ?";
    params.push(scope.state);
  }
  if (scope.excludeState) {
    query += " AND state != ?";
    params.push(scope.excludeState);
  }
  const remove = db.prepare("DELETE FROM nodes WHERE id = ?");
  for (const row of db.prepare(query).all(...params)) {
    const id = String(row.id);
    if (!scope.keep.has(id)) remove.run(id);
  }
}

/** `<home>/skills`: one node per skill folder or link. A folder with no `SKILL.md` is not a skill. */
export const scanUserSkills = Effect.fn("TareCapabilities.scanUserSkills")(function* (
  db: Store.Store,
  home: string,
) {
  const path = yield* Path.Path;
  const shelved = yield* protectedIds(home, "skills");
  const roots = yield* resolveRoots(home);
  const root = path.join(home, "skills");
  const used = new Set<string>();
  const rows: NodeRow[] = [];
  for (const name of yield* listFolder(root)) {
    const entry = path.join(root, name);
    const file = path.join(entry, "SKILL.md");
    let info: Found;
    if (yield* isSymlink(entry)) {
      info = yield* classifySkillLink(entry, name, roots);
    } else if ((yield* typeOf(entry)) === "Directory") {
      const loaded = yield* load(file);
      if (loaded.missing) continue;
      info = found(loaded, "skill", name, "user-authored");
    } else {
      continue;
    }
    rows.push({
      ...assignId(info, `skill:${name}`, used),
      kind: "skill",
      path: file,
      state: "live",
    });
  }
  yield* Store.attempt("scanUserSkills", () =>
    Store.transaction(db, () => {
      upsert(db, rows);
      prune(db, {
        kind: "skill",
        origin: "user-authored",
        keep: new Set([...used, ...shelved]),
        excludeState: "vaulted",
      });
    }),
  );
  return rows.length;
});

/** `<home>/agents`: one node per `.md` file or link. */
export const scanAgents = Effect.fn("TareCapabilities.scanAgents")(function* (
  db: Store.Store,
  home: string,
) {
  const path = yield* Path.Path;
  const shelved = yield* protectedIds(home, "agents");
  const roots = yield* resolveRoots(home);
  const root = path.join(home, "agents");
  const used = new Set<string>();
  const rows: NodeRow[] = [];
  for (const name of yield* listFolder(root)) {
    const entry = path.join(root, name);
    const { stem, suffix } = splitSuffix(name);
    let info: Found;
    if (yield* isSymlink(entry)) {
      info = yield* classifyAgentLink(entry, stem, roots);
    } else if (suffix === ".md" && (yield* typeOf(entry)) === "File") {
      info = found(yield* load(entry), "agent", stem, "user-authored");
    } else {
      continue;
    }
    rows.push({
      ...assignId(info, `agent:${stem}`, used),
      kind: "agent",
      path: entry,
      state: "live",
    });
  }
  yield* Store.attempt("scanAgents", () =>
    Store.transaction(db, () => {
      upsert(db, rows);
      prune(db, {
        kind: "agent",
        origin: "user-authored",
        keep: new Set([...used, ...shelved]),
        excludeState: "vaulted",
      });
    }),
  );
  return rows.length;
});

type VersionPart = readonly [rank: 0, value: number] | readonly [rank: 1, value: string];

/**
 * `scan._version_key`: `0.10.0` above `0.9.0`, and any number above a word such as `unknown`.
 * The Python means the same and picks `unknown`, its key ranking words above numbers.
 */
const versionKey = (version: string): ReadonlyArray<VersionPart> =>
  version.split(".").map((part) => (/^[0-9]+$/.test(part) ? [0, Number(part)] : [1, part]));

const compareVersions = (a: ReadonlyArray<VersionPart>, b: ReadonlyArray<VersionPart>) => {
  const shared = Math.min(a.length, b.length);
  for (let index = 0; index < shared; index++) {
    const left = a[index]!;
    const right = b[index]!;
    if (left[0] !== right[0]) return right[0] - left[0];
    if (left[1] !== right[1]) return left[1] < right[1] ? -1 : 1;
  }
  return a.length - b.length;
};

/** The `skills/` folder of a plugin's highest version; older version folders are ignored. */
const pluginSkillsRoot = Effect.fn("TareCapabilities.pluginSkillsRoot")(function* (
  pluginDir: string,
) {
  const path = yield* Path.Path;
  let best: { readonly key: ReadonlyArray<VersionPart>; readonly skills: string } | null = null;
  for (const version of yield* listFolder(pluginDir)) {
    const skills = path.join(pluginDir, version, "skills");
    if ((yield* typeOf(skills)) !== "Directory") continue;
    const key = versionKey(version);
    if (best === null || compareVersions(key, best.key) > 0) best = { key, skills };
  }
  return best?.skills ?? null;
});

/**
 * `scan._plugin_skill_dirs`: every folder holding a `SKILL.md`, however deep, except one inside
 * another skill's folder: a `SKILL.md` under its `references/` is a document, not a skill.
 */
const pluginSkillDirs = Effect.fn("TareCapabilities.pluginSkillDirs")(function* (
  skillsRoot: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* fs
    .readDirectory(skillsRoot, { recursive: true })
    .pipe(Effect.mapError((cause) => new CapabilityScanError({ path: skillsRoot, cause })));
  const dirs = [
    ...new Set(
      files.filter((file) => path.basename(file) === "SKILL.md").map((file) => path.dirname(file)),
    ),
  ].map((dir) => (dir === "." ? [] : dir.split(path.sep)));
  return dirs
    .filter(
      (dir) =>
        !dirs.some(
          (other) => other.length < dir.length && other.every((part, index) => part === dir[index]),
        ),
    )
    .toSorted(compareParts);
});

/** `scan._enabled_plugins`: a plugin `settings.json` does not mention is enabled. */
const enabledPlugins = Effect.fn("TareCapabilities.enabledPlugins")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const bytes = yield* fs.readFile(path.join(home, "settings.json")).pipe(Effect.option);
  if (bytes._tag === "None") return {};
  const data = parseJson(decodeUtf8(bytes.value));
  return isRecord(data) && isRecord(data.enabledPlugins) ? data.enabledPlugins : {};
});

/** The plugin cache: one node per skill, `plugin-disabled` when its plugin is switched off. */
export const scanPluginSkills = Effect.fn("TareCapabilities.scanPluginSkills")(function* (
  db: Store.Store,
  home: string,
) {
  const path = yield* Path.Path;
  // A promoted skill already holds its plugin id as a user-authored row; claiming it back here
  // would undo the promotion on the next scan.
  const claimed = yield* Store.attempt("scanPluginSkills", () =>
    db
      .prepare("SELECT id FROM nodes WHERE origin = 'user-authored'")
      .all()
      .map((row) => String(row.id)),
  ).pipe(Effect.map((ids) => new Set(ids)));
  const enabled = yield* enabledPlugins(home);
  const cache = path.join(home, "plugins", "cache");
  const rows: NodeRow[] = [];
  for (const marketplace of yield* listFolder(cache)) {
    const marketplaceDir = path.join(cache, marketplace);
    if ((yield* typeOf(marketplaceDir)) !== "Directory") continue;
    for (const plugin of yield* listFolder(marketplaceDir)) {
      const pluginDir = path.join(marketplaceDir, plugin);
      if ((yield* typeOf(pluginDir)) !== "Directory") continue;
      const skillsRoot = yield* pluginSkillsRoot(pluginDir);
      if (skillsRoot === null) continue;
      const switchedOn = enabled[`${plugin}@${marketplace}`];
      for (const parts of yield* pluginSkillDirs(skillsRoot)) {
        const id = `skill:${plugin}@${marketplace}:${parts.length === 0 ? "." : parts.join("/")}`;
        if (claimed.has(id)) continue;
        const file = path.join(skillsRoot, ...parts, "SKILL.md");
        const fallback = parts.at(-1) ?? path.basename(skillsRoot);
        rows.push({
          ...found(yield* load(file), "skill", fallback, "plugin"),
          id,
          kind: "skill",
          path: file,
          state: switchedOn === undefined || truthy(switchedOn) ? "live" : "plugin-disabled",
          providerPlugin: plugin,
          marketplace,
        });
      }
    }
  }
  yield* Store.attempt("scanPluginSkills", () =>
    Store.transaction(db, () => {
      upsert(db, rows);
      prune(db, { kind: "skill", origin: "plugin", keep: new Set(rows.map((row) => row.id)) });
    }),
  );
  return rows.length;
});

/** The vault manifest: one `vaulted` node per entry that has not been restored. */
export const scanVaulted = Effect.fn("TareCapabilities.scanVaulted")(function* (
  db: Store.Store,
  home: string,
) {
  const path = yield* Path.Path;
  if (!(yield* Vault.isInitialized(home))) return 0;
  const manifest = yield* Vault.readManifest(home);
  const rows: NodeRow[] = [];
  for (const kind of Vault.KINDS) {
    const prefix = kind === "skills" ? "skill" : "agent";
    for (const key of Object.keys(manifest[kind]).toSorted()) {
      if (Vault.isRestored(manifest[kind][key])) continue;
      const file = Vault.sourcePath(path, home, key, kind);
      rows.push({
        ...found(yield* load(file), prefix, key, "user-authored"),
        kind: prefix,
        path: file,
        state: "vaulted",
      });
    }
  }
  yield* Store.attempt("scanVaulted", () =>
    Store.transaction(db, () => {
      upsert(db, rows);
      for (const kind of ["skill", "agent"] as const) {
        prune(db, {
          kind,
          origin: "user-authored",
          state: "vaulted",
          keep: new Set(rows.filter((row) => row.kind === kind).map((row) => row.id)),
        });
      }
    }),
  );
  return rows.length;
});

/** The four scanners in `tare scan`'s order: the vault first, so a corrupt manifest stops it all. */
export const scan = Effect.fn("TareCapabilities.scan")(function* (db: Store.Store, home: string) {
  const vaulted = yield* scanVaulted(db, home);
  const skills = yield* scanUserSkills(db, home);
  const agents = yield* scanAgents(db, home);
  const pluginSkills = yield* scanPluginSkills(db, home);
  return { skills: skills + pluginSkills, pluginSkills, agents, vaulted };
});
