/**
 * "What do I already have for this job?" (`lookup.py`). A shelved capability stays in the graph
 * and lookup is the only way back to it, so nothing here filters on state.
 */
import { pythonJson, utcIsoSeconds } from "@t3tools/tare-library/format";

import * as Store from "./store.ts";

/**
 * How far use moves the ranking. It multiplies the text score: FTS5's `bm25` is around 1e-6, so
 * an added term would decide every query by use alone.
 */
export const USAGE_PRIOR_WEIGHT = 0.5;
const CHAIN_LIMIT = 5;
const RETURNED_LIMIT = 5;

export interface LookupResult {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly state: string;
  readonly purposeLine: string;
  readonly whenToUse: string;
  readonly invocations: number;
  readonly score: number;
  /** Edges touching the node, each as `<source> --(<type>)--> <target>` in recorded direction. */
  readonly chains: ReadonlyArray<string>;
}

const stringOr = (value: unknown, fallback: string) =>
  value === null || value === undefined || value === "" ? fallback : String(value);

/** `lookup.reindex`: `nodes_fts` rebuilt from `nodes`. Lookup never does this itself. */
export function reindex(db: Store.Store): number {
  return Store.transaction(db, () => {
    db.exec("DELETE FROM nodes_fts");
    const rows = db
      .prepare("SELECT rowid AS rid, name, purpose_line, when_to_use, tags, desc_raw FROM nodes")
      .all();
    const insert = db.prepare(
      "INSERT INTO nodes_fts (rowid, name, purpose_line, when_to_use, tags, desc_raw) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const row of rows) {
      insert.run(
        Number(row.rid),
        stringOr(row.name, ""),
        stringOr(row.purpose_line, ""),
        stringOr(row.when_to_use, ""),
        stringOr(row.tags, ""),
        stringOr(row.desc_raw, ""),
      );
    }
    return rows.length;
  });
}

/**
 * `lookup._fts_query`: every word quoted, so `and` or `near` is searched for and not obeyed, and
 * joined with OR, so one word that matches nothing does not hide a strong hit.
 */
const ftsQuery = (query: string) =>
  (query.toLowerCase().match(/[A-Za-z0-9]+/g) ?? []).map((token) => `"${token}"`).join(" OR ");

function chainsFor(db: Store.Store, id: string, name: string) {
  const nameOf = db.prepare("SELECT name FROM nodes WHERE id = ?");
  const other = (otherId: string) => stringOr(nameOf.get(otherId)?.name, otherId);
  return db
    .prepare("SELECT src, dst, type FROM edges WHERE src = ? OR dst = ? ORDER BY type, dst, src")
    .all(id, id)
    .slice(0, CHAIN_LIMIT)
    .map((row) =>
      row.src === id
        ? `${name} --(${String(row.type)})--> ${other(String(row.dst))}`
        : `${other(String(row.src))} --(${String(row.type)})--> ${name}`,
    );
}

/** `lookup.lookup`: BM25 over the index, nudged by how often each capability was used. */
export function lookup(db: Store.Store, query: string, limit = 5): ReadonlyArray<LookupResult> {
  const match = ftsQuery(query);
  if (!match) return [];
  const rows = db
    .prepare(
      `SELECT n.id AS id, n.kind AS kind, n.name AS name, n.state AS state,
              n.purpose_line AS purpose_line, n.when_to_use AS when_to_use,
              COALESCE(u.invocations, 0) AS invocations,
              bm25(nodes_fts) AS raw_bm25
       FROM nodes_fts
       JOIN nodes n ON n.rowid = nodes_fts.rowid
       LEFT JOIN usage u ON u.node_id = n.id
       WHERE nodes_fts MATCH ?`,
    )
    .all(match);
  return rows
    .map((row) => {
      const invocations = Number(row.invocations);
      // `bm25` is more negative for a better match.
      const score = -Number(row.raw_bm25) * (1 + USAGE_PRIOR_WEIGHT * Math.log1p(invocations));
      return { row, invocations, score };
    })
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ row, invocations, score }) => ({
      id: String(row.id),
      name: String(row.name),
      kind: String(row.kind),
      state: stringOr(row.state, ""),
      purposeLine: stringOr(row.purpose_line, ""),
      whenToUse: stringOr(row.when_to_use, ""),
      invocations,
      score,
      chains: chainsFor(db, String(row.id), String(row.name)),
    }));
}

/** `memory.current_project`: a working directory as Claude Code names its transcript folder. */
export const projectKey = (cwd: string) => `-${cwd.replaceAll("/", "-").replace(/^-+/, "")}`;

/** `datetime.now(timezone.utc).isoformat()`: microseconds, left out when they are zero. */
const utcIso = (epochMs: number) => {
  const millis = ((epochMs % 1000) + 1000) % 1000;
  const fraction = millis === 0 ? "" : `.${String(millis).padStart(3, "0")}000`;
  return `${utcIsoSeconds(epochMs).slice(0, 19)}${fraction}+00:00`;
};

/**
 * `memory.record_lookup`: a search that found nothing is a `miss`, the one sign that the
 * developer wanted something the machine could not offer; any other is a `lookup` on its top hit.
 */
export function recordLookup(
  db: Store.Store,
  input: {
    readonly query: string;
    readonly results: ReadonlyArray<LookupResult>;
    readonly project: string;
    readonly nowMs: number;
  },
) {
  const query = input.query.trim();
  if (!query) return;
  const [top] = input.results;
  const payload = top
    ? {
        query,
        top: top.name,
        state: top.state,
        returned: input.results.slice(0, RETURNED_LIMIT).map((result) => result.name),
        project: input.project,
      }
    : { query, project: input.project };
  Store.transaction(db, () => {
    db.prepare("INSERT INTO events (ts, kind, node_id, payload) VALUES (?, ?, ?, ?)").run(
      utcIso(input.nowMs),
      top ? "lookup" : "miss",
      top?.id ?? null,
      pythonJson(payload),
    );
  });
}

/**
 * `memory.record_activation`: a capability pulled back onto the load path. One that was shelved
 * says the shelving decision was wrong, which is what the learner reads. Runs inside the caller's
 * transaction.
 */
export function recordActivation(
  db: Store.Store,
  input: {
    readonly nodeId: string;
    /** As the caller typed it. */
    readonly name: string;
    readonly was: string;
    readonly project: string;
    readonly nowMs: number;
  },
) {
  db.prepare("INSERT INTO events (ts, kind, node_id, payload) VALUES (?, ?, ?, ?)").run(
    utcIso(input.nowMs),
    "activation",
    input.nodeId,
    pythonJson({ name: input.name, was: input.was, project: input.project }),
  );
}

export interface ShelvedSummary {
  readonly count: number;
  /** How many of each kind, sorted by kind. */
  readonly kinds: ReadonlyArray<readonly [kind: string, count: number]>;
  /** The most common tags among them, most common first. */
  readonly tags: ReadonlyArray<string>;
}

const SUMMARY_TAGS = 12;

/**
 * What is in the vault, in the shape `tare hookline` reports: a bare count gives nobody a reason
 * to look, the subjects do. A disabled plugin's skills are not counted.
 */
export function shelvedSummary(db: Store.Store): ShelvedSummary {
  const rows = db.prepare("SELECT kind, tags FROM nodes WHERE state = 'vaulted'").all();
  const kinds = new Map<string, number>();
  const tags = new Map<string, number>();
  for (const row of rows) {
    const kind = String(row.kind);
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    for (const tag of stringOr(row.tags, "").split(",")) {
      const trimmed = tag.trim();
      if (trimmed) tags.set(trimmed, (tags.get(trimmed) ?? 0) + 1);
    }
  }
  return {
    count: rows.length,
    kinds: [...kinds].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    // A stable sort keeps first-seen order among equals, as `Counter.most_common` does.
    tags: [...tags]
      .toSorted(([, a], [, b]) => b - a)
      .slice(0, SUMMARY_TAGS)
      .map(([tag]) => tag),
  };
}
