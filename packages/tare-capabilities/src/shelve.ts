/**
 * Deciding what to shelve, and shelving it (`shelve.py`, mechanism 1): the developer's own skills
 * and agents that no transcript shows in use move into the vault. A wrong candidate takes a real
 * capability out of the developer's setup, so the plan and the apply share one piece of code and
 * everything not shelved is reported with its reason.
 */
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { isPinned } from "./pin.ts";
import * as Store from "./store.ts";
import * as Vault from "./vault.ts";
import { exists, isSymlink } from "./walk.ts";

export type CapabilityKind = "skill" | "agent";

export type IneligibleReason = "pinned" | "protected" | "already-vaulted";

export interface Candidate {
  readonly id: string;
  readonly kind: CapabilityKind;
  readonly name: string;
  readonly path: string | null;
  readonly estTokens: number;
  readonly eligible: boolean;
  readonly reason: IneligibleReason | null;
  /** The used capability whose file names this one, when `reason` is `protected`. */
  readonly protectedBy: string | null;
}

export interface ShelveReport extends Omit<Candidate, "path"> {
  readonly status: "skipped" | "would-shelve" | "shelved" | "failed";
  readonly error?: string;
}

/**
 * With no record of anything being used, every capability looks equally unused and the whole
 * setup would be a candidate. A preview still lists; only an apply is refused.
 */
export class NoUsageEvidenceError extends Schema.TaggedError<NoUsageEvidenceError>()(
  "NoUsageEvidenceError",
  {},
) {
  override get message(): string {
    return "tare has no record of any skill or agent being used yet, so every one would look unused. Nothing was shelved.";
  }
}

const vaultKind = (kind: CapabilityKind): Vault.VaultKind =>
  kind === "skill" ? "skills" : "agents";

const usedIds = (db: Store.Store) =>
  new Set(
    db
      .prepare("SELECT node_id FROM usage WHERE invocations > 0")
      .all()
      .map((row) => String(row.node_id)),
  );

export const hasUsageEvidence = (db: Store.Store) =>
  Number(db.prepare("SELECT COUNT(*) AS n FROM usage").get()?.n ?? 0) > 0;

/**
 * `shelve._protected_capabilities`: every capability reachable over `routes-to` from a used one,
 * with the used one that reaches it first. All seeds advance one hop at a time together, so with
 * A (used) -> B (used) -> C, C belongs to B: walking from A alone would pass straight through B.
 * Seeds count as visited from the start, which makes a self-edge or a cycle a no-op.
 */
export function protectedCapabilities(db: Store.Store): ReadonlyMap<string, string> {
  const used = usedIds(db);
  const adjacency = new Map<string, string[]>();
  for (const row of db.prepare("SELECT src, dst FROM edges WHERE type = 'routes-to'").all()) {
    const src = String(row.src);
    adjacency.set(src, [...(adjacency.get(src) ?? []), String(row.dst)]);
  }
  const owner = new Map([...used].map((seed) => [seed, seed]));
  const visited = new Set(used);
  let frontier = [...used].toSorted();
  while (frontier.length > 0) {
    const proposals = new Map<string, string[]>();
    for (const node of frontier) {
      for (const next of adjacency.get(node) ?? []) {
        if (visited.has(next)) continue;
        proposals.set(next, [...(proposals.get(next) ?? []), owner.get(node)!]);
      }
    }
    for (const [node, owners] of proposals) {
      visited.add(node);
      owner.set(node, owners.toSorted()[0]!);
    }
    frontier = [...proposals.keys()].toSorted();
  }
  return new Map([...owner].filter(([id]) => !used.has(id)));
}

const isCapabilityKind = (kind: unknown): kind is CapabilityKind =>
  kind === "skill" || kind === "agent";

/**
 * `shelve.candidates`: every live capability of the developer's own that was never invoked, with
 * whether it may be shelved. A plugin skill linked into `skills/` belongs to the plugin and is not
 * listed at all.
 */
export const candidates = Effect.fn("TareCapabilities.shelveCandidates")(function* (
  db: Store.Store,
  home: string,
) {
  const { rows, used, guarded, nameOf } = yield* Store.attempt("shelveCandidates", () => {
    const names = db.prepare("SELECT name FROM nodes WHERE id = ?");
    return {
      rows: db
        .prepare(
          "SELECT id, kind, name, path, est_tokens, provider_plugin FROM nodes WHERE origin = 'user-authored' AND state = 'live'",
        )
        .all(),
      used: usedIds(db),
      guarded: protectedCapabilities(db),
      nameOf: (id: string) => {
        const name = names.get(id)?.name;
        return typeof name === "string" ? name : id;
      },
    };
  });
  const found: Candidate[] = [];
  for (const row of rows) {
    const id = String(row.id);
    if (!isCapabilityKind(row.kind) || row.provider_plugin || used.has(id)) continue;
    const name = String(row.name);
    const guard = guarded.get(id);
    const reason: IneligibleReason | null = isPinned(name, id)
      ? "pinned"
      : guard !== undefined
        ? "protected"
        : // A restored entry is live through a link; activate and deactivate own it.
          (yield* Vault.isStashed(home, name, vaultKind(row.kind)))
          ? "already-vaulted"
          : null;
    found.push({
      id,
      kind: row.kind,
      name,
      path: typeof row.path === "string" && row.path !== "" ? row.path : null,
      estTokens: Number(row.est_tokens ?? 0),
      eligible: reason === null,
      reason,
      protectedBy: reason === "protected" && guard !== undefined ? nameOf(guard) : null,
    });
  }
  return [
    ...found.filter((entry) => entry.kind === "skill"),
    ...found.filter((entry) => entry.kind === "agent"),
  ];
});

/**
 * What the vault takes for a node: the skill's folder or the agent's file, always from the path
 * the scan recorded and never from the name, which can differ from the name on disk. It has to be
 * a real entry directly inside the developer's own `skills/` or `agents/`: the graph is a file
 * other programs write, and this is about to move whatever it points at.
 */
export const stashSource = Effect.fn("TareCapabilities.stashSource")(function* (
  home: string,
  kind: CapabilityKind,
  file: string | null,
) {
  const path = yield* Path.Path;
  if (file === null) {
    return yield* new Vault.VaultWriteError({ detail: "node has no recorded path" });
  }
  const source = kind === "skill" ? path.dirname(file) : file;
  const folder = path.join(home, vaultKind(kind));
  if (path.dirname(source) !== folder) {
    return yield* new Vault.VaultWriteError({
      detail: `${source} is not directly inside ${folder}`,
    });
  }
  if (!(yield* exists(file))) {
    return yield* new Vault.VaultWriteError({ detail: `${source} is not on disk` });
  }
  if (yield* isSymlink(source)) {
    return yield* new Vault.VaultWriteError({
      detail: `${source} is a link to a capability kept somewhere else`,
    });
  }
  return source;
});

/** Moves one capability into the vault and marks its node, as one step of a sweep or on its own. */
export const stashNode = Effect.fn("TareCapabilities.stashNode")(function* (
  db: Store.Store,
  home: string,
  node: { readonly id: string; readonly kind: CapabilityKind; readonly path: string | null },
) {
  const source = yield* stashSource(home, node.kind, node.path);
  yield* Vault.stash(home, source, vaultKind(node.kind));
  yield* Store.write(db, "shelve", () =>
    db.prepare("UPDATE nodes SET state = 'vaulted' WHERE id = ?").run(node.id),
  );
});

const skip = ({ path: _, ...entry }: Candidate): ShelveReport => ({ ...entry, status: "skipped" });

/** `shelve.shelve_user` as a dry run: one report per candidate, eligible or not. Moves nothing. */
export const preview = Effect.fn("TareCapabilities.shelvePreview")(function* (
  db: Store.Store,
  home: string,
) {
  return (yield* candidates(db, home)).map((entry): ShelveReport =>
    entry.eligible ? { ...skip(entry), status: "would-shelve" } : skip(entry),
  );
});

/**
 * `shelve.shelve_user` applied. Each capability is shelved on its own, so one failure does not
 * stop the rest; with `only`, an eligible one that is not named is left where it is.
 */
export const apply = Effect.fn("TareCapabilities.shelveApply")(function* (
  db: Store.Store,
  home: string,
  only?: ReadonlySet<string>,
) {
  if (!(yield* Store.attempt("shelveApply", () => hasUsageEvidence(db)))) {
    return yield* new NoUsageEvidenceError();
  }
  const reports: ShelveReport[] = [];
  for (const entry of yield* candidates(db, home)) {
    if (!entry.eligible || (only && !only.has(entry.id))) {
      reports.push(skip(entry));
      continue;
    }
    const error = yield* stashNode(db, home, entry).pipe(
      Effect.as(null),
      Effect.catch((failure) => Effect.succeed(failure.message)),
    );
    reports.push(
      error === null
        ? { ...skip(entry), status: "shelved" }
        : { ...skip(entry), status: "failed", error },
    );
  }
  return reports;
});
