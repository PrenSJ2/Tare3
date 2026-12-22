/**
 * The way back (`activate.py`): `activate` makes a shelved capability live again, `deactivate`
 * undoes that, and `shelve` puts one named capability away, which the Python cannot do. A name
 * here is a graph id, a declared name, or a name on disk that the graph has never seen.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { isPinned } from "./pin.ts";
import { isRecord, repr } from "./python.ts";
import * as Settings from "./settings.ts";
import { type CapabilityKind, stashNode } from "./shelve.ts";
import * as Store from "./store.ts";
import * as Vault from "./vault.ts";
import { isSymlink } from "./walk.ts";

export interface ChangeResult {
  readonly ok: boolean;
  readonly action: "none" | "restore" | "unrestore" | "enable-plugin" | "stash";
  readonly id: string;
  readonly message: string;
  /** The state it left, when something changed. `vaulted` means a shelving decision was wrong. */
  readonly was?: "vaulted" | "plugin-disabled";
  /** Skills that were linked onto the load path for a plugin and are served by it again. */
  readonly unpromoted?: ReadonlyArray<string>;
  /** The restored capability's file, for a caller that wants to read it straight away. */
  readonly path?: string;
}

interface Node {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly state: string;
  readonly origin: string | null;
  readonly providerPlugin: string | null;
  readonly marketplace: string | null;
  readonly path: string | null;
}

const textOrNull = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

const toNode = (row: Record<string, unknown>): Node => ({
  id: String(row.id),
  kind: String(row.kind),
  name: String(row.name),
  state: String(row.state),
  origin: textOrNull(row.origin),
  providerPlugin: textOrNull(row.provider_plugin),
  marketplace: textOrNull(row.marketplace),
  path: textOrNull(row.path),
});

/** `activate._find_nodes`: an id is exact; only without one is the declared name tried. */
function findNodes(db: Store.Store, name: string): ReadonlyArray<Node> {
  const byId = db.prepare("SELECT * FROM nodes WHERE id = ?").get(name);
  if (byId) return [toNode(byId)];
  return db.prepare("SELECT * FROM nodes WHERE name = ? ORDER BY id").all(name).map(toNode);
}

const nodeById = (db: Store.Store, id: string) => {
  const row = db.prepare("SELECT * FROM nodes WHERE id = ?").get(id);
  return row ? toNode(row) : null;
};

const ambiguous = (name: string, rows: ReadonlyArray<Node>) =>
  new Vault.VaultLookupError({
    detail: `${repr(name)} matches more than one capability: ${rows
      .map((row) => `${row.id} (state=${row.state})`)
      .join(", ")}; retry with a specific id`,
  });

const resolveNodes = Effect.fn("TareCapabilities.resolveNodes")(function* (
  db: Store.Store,
  name: string,
) {
  const rows = yield* Store.attempt("findNodes", () => findNodes(db, name));
  if (rows.length > 1) return yield* ambiguous(name, rows);
  return rows[0] ?? null;
});

const vaultKind = (kind: string): Vault.VaultKind => (kind === "skill" ? "skills" : "agents");

/**
 * `activate._resolve_via_vault`: a name that is only a name on disk matches nothing in the graph,
 * so it is tried against the manifest, both kinds.
 */
const resolveViaVault = Effect.fn("TareCapabilities.resolveViaVault")(function* (
  home: string,
  name: string,
) {
  if (!(yield* Vault.isInitialized(home))) return null;
  const found: Array<{ readonly kind: Vault.VaultKind; readonly key: string }> = [];
  for (const kind of Vault.KINDS) {
    const key = yield* Vault.resolveName(home, name, kind).pipe(
      Effect.mapError((error) =>
        error._tag === "VaultLookupError"
          ? new Vault.VaultLookupError({
              detail: `${repr(name)} is ambiguous in the vault: ${error.detail}`,
            })
          : error,
      ),
    );
    if (key !== null) found.push({ kind, key });
  }
  if (found.length > 1) {
    return yield* new Vault.VaultLookupError({
      detail: `${repr(name)} matches vaulted entries of more than one kind: [${found
        .map(({ kind, key }) => `(${repr(kind)}, ${repr(key)})`)
        .join(", ")}]; retry with a specific id`,
    });
  }
  return found[0] ?? null;
});

const capabilityFile = (live: string, kind: Vault.VaultKind) =>
  Effect.map(Path.Path, (path) => (kind === "skills" ? path.join(live, "SKILL.md") : live));

const setState = (db: Store.Store, id: string, state: "live" | "vaulted") =>
  Store.write(db, "setState", () =>
    db.prepare("UPDATE nodes SET state = ? WHERE id = ?").run(state, id),
  );

const activateNode = Effect.fn("TareCapabilities.activateNode")(function* (
  db: Store.Store,
  home: string,
  node: Node,
) {
  if (node.state !== "vaulted") {
    return {
      ok: true,
      action: "none",
      id: node.id,
      message: `${node.id} is already ${node.state}; nothing to activate`,
    } satisfies ChangeResult;
  }
  const kind = vaultKind(node.kind);
  const restored = yield* Vault.restore(home, node.name, kind).pipe(
    Effect.catchTags({ VaultWriteError: (error) => Effect.succeed(error) }),
  );
  if (typeof restored !== "string") {
    return {
      ok: false,
      action: "restore",
      id: node.id,
      message: `failed to restore ${node.id}: ${restored.message}`,
    } satisfies ChangeResult;
  }
  // A shelved node and its restored self share an id, so the row is flipped where it stands.
  yield* setState(db, node.id, "live");
  return {
    ok: true,
    action: "restore",
    id: node.id,
    was: "vaulted",
    message: `restored ${node.id}`,
    path: yield* capabilityFile(restored, kind),
  } satisfies ChangeResult;
});

const pluginMatches = (enabled: Record<string, unknown>, name: string, disabled: boolean) =>
  Object.entries(enabled)
    .filter(
      ([key, value]) =>
        (value === false) === disabled && (key === name || key.split("@")[0] === name),
    )
    .map(([key]) => key);

/**
 * `activate._unpromote_plugin`: a skill linked into `skills/` for a disabled plugin would be
 * served twice once the plugin is back. Scoped by plugin and marketplace both, since plugin names
 * repeat across marketplaces.
 */
const unpromotePlugin = Effect.fn("TareCapabilities.unpromotePlugin")(function* (
  db: Store.Store,
  home: string,
  pluginKey: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const at = pluginKey.indexOf("@");
  const plugin = at === -1 ? pluginKey : pluginKey.slice(0, at);
  const marketplace = at === -1 ? "" : pluginKey.slice(at + 1);
  const rows = yield* Store.attempt("unpromotePlugin", () =>
    db
      .prepare(
        "SELECT id, path FROM nodes WHERE kind='skill' AND origin='user-authored' AND provider_plugin = ? AND marketplace = ?",
      )
      .all(plugin, marketplace),
  );
  const skills = path.join(home, "skills");
  for (const row of rows) {
    if (typeof row.path !== "string" || row.path === "") continue;
    const link = path.dirname(row.path);
    // Only a link directly in the developer's `skills/` is one a promotion made.
    if (path.dirname(link) === skills && (yield* isSymlink(link))) {
      yield* fs.remove(link).pipe(Effect.ignore);
    }
  }
  const ids = rows.map((row) => String(row.id));
  if (ids.length > 0) {
    yield* Store.write(db, "unpromotePlugin", () => {
      const update = db.prepare("UPDATE nodes SET origin='plugin', state='live' WHERE id = ?");
      for (const id of ids) update.run(id);
    });
  }
  return ids;
});

const noMatch = (name: string): ChangeResult => ({
  ok: false,
  action: "none",
  id: name,
  message: `${repr(name)} does not match a vaulted capability or a disabled plugin`,
});

const activatePlugin = Effect.fn("TareCapabilities.activatePlugin")(function* (
  db: Store.Store,
  home: string,
  name: string,
) {
  const loaded = yield* Settings.load(home).pipe(Effect.result);
  if (loaded._tag === "Failure") {
    return {
      ok: false,
      action: "none",
      id: name,
      message: `settings.json is unreadable: ${loaded.failure.message}`,
    } satisfies ChangeResult;
  }
  const data = loaded.success;
  const enabled = data.enabledPlugins;
  if (!isRecord(enabled)) return noMatch(name);
  const matches = pluginMatches(enabled, name, true);
  if (matches.length > 1) {
    return yield* new Vault.VaultLookupError({
      detail: `${repr(name)} matches more than one disabled plugin: [${matches.map(repr).join(", ")}]; retry with an exact 'plugin@marketplace' key`,
    });
  }
  const [pluginKey] = matches;
  if (pluginKey === undefined) return noMatch(name);
  const saved = yield* Settings.save(home, {
    ...data,
    enabledPlugins: { ...enabled, [pluginKey]: true },
  }).pipe(Effect.result);
  if (saved._tag === "Failure") {
    return {
      ok: false,
      action: "enable-plugin",
      id: pluginKey,
      message: `failed to re-enable ${pluginKey}: ${saved.failure.message}`,
    } satisfies ChangeResult;
  }
  const unpromoted = yield* unpromotePlugin(db, home, pluginKey);
  return {
    ok: true,
    action: "enable-plugin",
    id: pluginKey,
    was: "plugin-disabled",
    message:
      unpromoted.length === 0
        ? `re-enabled plugin ${pluginKey}`
        : `re-enabled plugin ${pluginKey}; un-promoted ${unpromoted.length} skill(s) that were symlinked onto the load path so ${pluginKey} is not served twice: ${unpromoted.toSorted().join(", ")}`,
    unpromoted,
  } satisfies ChangeResult;
});

/**
 * `activate.activate`: a shelved skill or agent is linked back from the vault; failing that, a
 * disabled plugin by that name is switched on again. Without `plugins` only the vault is used and
 * `settings.json` is neither read nor written: a plugin may have been switched off by hand, and
 * switching one on loads its hooks and servers into every later session.
 */
export const activate = Effect.fn("TareCapabilities.activate")(function* (
  db: Store.Store,
  home: string,
  name: string,
  options?: { readonly plugins?: boolean },
) {
  const plugins = options?.plugins ?? true;
  const node = yield* resolveNodes(db, name);
  if (node !== null && node.state === "plugin-disabled" && node.providerPlugin !== null) {
    const pluginKey =
      node.marketplace === null
        ? node.providerPlugin
        : `${node.providerPlugin}@${node.marketplace}`;
    if (!plugins) {
      return {
        ok: false,
        action: "none",
        id: node.id,
        message: `${node.id} belongs to the plugin ${pluginKey}, which is switched off; only the developer switches a plugin back on`,
      } satisfies ChangeResult;
    }
    // The Python answers "already plugin-disabled" for one skill of a disabled plugin. Its plugin
    // is what a person naming that skill wants back.
    return yield* activatePlugin(db, home, pluginKey);
  }
  if (node !== null) return yield* activateNode(db, home, node);
  const vaulted = yield* resolveViaVault(home, name);
  if (vaulted === null) {
    if (!plugins) {
      return {
        ok: false,
        action: "none",
        id: name,
        message: `${repr(name)} does not match a shelved skill or agent`,
      } satisfies ChangeResult;
    }
    // `skill:<plugin>@<marketplace>:<skill>` for a plugin the graph has not seen names the plugin.
    return yield* activatePlugin(db, home, /^skill:([^:]+@[^:]+):/.exec(name)?.[1] ?? name);
  }
  const id = yield* Vault.vaultedNodeId(home, vaulted.key, vaulted.kind);
  const row = yield* Store.attempt("activate", () => nodeById(db, id));
  if (row !== null) return yield* activateNode(db, home, row);
  // In the vault, and the graph has not been scanned since.
  const live = yield* Vault.restore(home, name, vaulted.kind);
  return {
    path: yield* capabilityFile(live, vaulted.kind),
    ok: true,
    action: "restore",
    id,
    was: "vaulted",
    message: `restored ${id}`,
  } satisfies ChangeResult;
});

const deactivateNode = Effect.fn("TareCapabilities.deactivateNode")(function* (
  db: Store.Store,
  home: string,
  node: Node,
) {
  if (node.state !== "live") {
    return {
      ok: true,
      action: "none",
      id: node.id,
      message: `${node.id} is already ${node.state}; nothing to deactivate`,
    } satisfies ChangeResult;
  }
  if (node.origin !== "user-authored" || node.providerPlugin !== null) {
    return {
      ok: false,
      action: "none",
      id: node.id,
      message: `${node.id} is served by a plugin, not a vault restore; deactivate cannot re-disable a plugin`,
    } satisfies ChangeResult;
  }
  if (!(yield* Vault.isStashed(home, node.name, vaultKind(node.kind)))) {
    return {
      ok: false,
      action: "none",
      id: node.id,
      message: `${node.id} was not restored from the vault; nothing to deactivate`,
    } satisfies ChangeResult;
  }
  const failure = yield* Vault.unrestore(home, node.name, vaultKind(node.kind)).pipe(
    Effect.as(null),
    Effect.catchTags({ VaultWriteError: (error) => Effect.succeed(error.message) }),
  );
  if (failure !== null) {
    return {
      ok: false,
      action: "unrestore",
      id: node.id,
      message: `failed to unrestore ${node.id}: ${failure}`,
    } satisfies ChangeResult;
  }
  yield* setState(db, node.id, "vaulted");
  return {
    ok: true,
    action: "unrestore",
    id: node.id,
    message: `unrestored ${node.id}`,
  } satisfies ChangeResult;
});

/** `activate.deactivate`: undoes a vault restore. It cannot switch a plugin off, and says so. */
export const deactivate = Effect.fn("TareCapabilities.deactivate")(function* (
  db: Store.Store,
  home: string,
  name: string,
) {
  const node = yield* resolveNodes(db, name);
  if (node !== null) return yield* deactivateNode(db, home, node);
  const vaulted = yield* resolveViaVault(home, name);
  if (vaulted !== null) {
    const id = yield* Vault.vaultedNodeId(home, vaulted.key, vaulted.kind);
    yield* Vault.unrestore(home, name, vaulted.kind);
    return {
      ok: true,
      action: "unrestore",
      id,
      message: `unrestored ${id}`,
    } satisfies ChangeResult;
  }
  const loaded = yield* Settings.load(home).pipe(Effect.result);
  if (loaded._tag === "Failure") {
    return {
      ok: false,
      action: "none",
      id: name,
      message: `settings.json is unreadable: ${loaded.failure.message}`,
    } satisfies ChangeResult;
  }
  const enabled = loaded.success.enabledPlugins;
  if (isRecord(enabled) && pluginMatches(enabled, name, false).length > 0) {
    return {
      ok: false,
      action: "none",
      id: name,
      message: `${repr(name)} looks like an enabled plugin, not a vaulted capability; deactivate cannot re-disable a plugin`,
    } satisfies ChangeResult;
  }
  return {
    ok: false,
    action: "none",
    id: name,
    message: `${repr(name)} was not vaulted; nothing to deactivate`,
  } satisfies ChangeResult;
});

const isCapabilityKind = (kind: string): kind is CapabilityKind =>
  kind === "skill" || kind === "agent";

/**
 * Puts one named capability away. One that came back from the vault has its link removed; one
 * that was never shelved moves into the vault. A pinned capability and a plugin's skill are
 * refused: the first is never shelved, the second cannot be without its plugin.
 */
export const shelve = Effect.fn("TareCapabilities.shelveOne")(function* (
  db: Store.Store,
  home: string,
  name: string,
) {
  const node = yield* resolveNodes(db, name);
  if (node === null) {
    return {
      ok: false,
      action: "none",
      id: name,
      message: `${repr(name)} does not match a skill or agent tare knows`,
    } satisfies ChangeResult;
  }
  const refused = (message: string): ChangeResult => ({
    ok: false,
    action: "none",
    id: node.id,
    message,
  });
  if (node.state !== "live") {
    return {
      ok: true,
      action: "none",
      id: node.id,
      message: `${node.id} is already ${node.state}; nothing to shelve`,
    } satisfies ChangeResult;
  }
  if (!isCapabilityKind(node.kind) || node.origin !== "user-authored" || node.providerPlugin) {
    return refused(`${node.id} is not one of your own skills or agents; only those can be shelved`);
  }
  if (isPinned(node.name, node.id)) {
    return refused(`${node.id} is pinned and is never shelved`);
  }
  if (yield* Vault.isStashed(home, node.name, vaultKind(node.kind))) {
    return yield* deactivateNode(db, home, node);
  }
  const failure = yield* stashNode(db, home, {
    id: node.id,
    kind: node.kind,
    path: node.path,
  }).pipe(
    Effect.as(null),
    Effect.catchTags({ VaultWriteError: (error) => Effect.succeed(error.message) }),
  );
  return failure === null
    ? ({
        ok: true,
        action: "stash",
        id: node.id,
        message: `shelved ${node.id}`,
      } satisfies ChangeResult)
    : ({
        ok: false,
        action: "stash",
        id: node.id,
        message: `failed to shelve ${node.id}: ${failure}`,
      } satisfies ChangeResult);
});
