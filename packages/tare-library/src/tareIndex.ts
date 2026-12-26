import * as NodeSqlite from "node:sqlite";

/** How soon after an offer a use counts as following it (`triggers.FOLLOW_WINDOW`). */
const FOLLOW_WINDOW_MS = 30 * 60_000;

export interface SkillUse {
  readonly invocations: number;
  readonly lastUsed: string | null;
  readonly offered: number;
  readonly usedAfterOffer: number;
}

interface EventRow {
  readonly ts: string;
  readonly kind: string;
  readonly node_id: string;
  readonly payload: string | null;
}

const payloadField = (payload: string | null, key: string) => {
  try {
    const value = (JSON.parse(payload || "{}") as Record<string, unknown>)[key];
    return value === undefined || value === null ? "" : String(value);
  } catch {
    return "";
  }
};

const timestamp = (text: string) => {
  const at = Date.parse(String(text).replace("Z", "+00:00"));
  return Number.isNaN(at) ? null : at;
};

/** `triggers.measure`: per node, how often lookup offered it and it was used soon after. */
function measurePrecision(rows: ReadonlyArray<EventRow>) {
  const uses = new Map<string, number[]>();
  const push = (key: string, at: number) => {
    const list = uses.get(key);
    if (list) list.push(at);
    else uses.set(key, [at]);
  };
  for (const row of rows) {
    if (row.kind === "lookup") continue;
    const at = timestamp(row.ts);
    if (at === null) continue;
    push(`${row.node_id}\u0000${payloadField(row.payload, "project")}`, at);
    push(`${row.node_id}\u0000`, at);
  }
  const out = new Map<string, { offered: number; used: number }>();
  for (const row of rows) {
    if (row.kind !== "lookup") continue;
    const at = timestamp(row.ts);
    if (at === null) continue;
    const entry = out.get(row.node_id) ?? { offered: 0, used: 0 };
    out.set(row.node_id, entry);
    entry.offered += 1;
    const later = uses.get(`${row.node_id}\u0000${payloadField(row.payload, "project")}`);
    if (later?.some((use) => at <= use && use <= at + FOLLOW_WINDOW_MS)) entry.used += 1;
  }
  return out;
}

/**
 * Use counts from tare's index (`tare.db`), opened read-only; null until use has been mined from
 * the transcripts. Memory search and the capability graph create the file and its empty tables
 * themselves, so neither says anything about use: an empty `usage` table is "not mined yet",
 * the same evidence a sweep asks for before it shelves anything.
 */
export function readSkillUse(dbPath: string): ReadonlyMap<string, SkillUse> | null {
  const db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true, allowExtension: false });
  try {
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => String(row.name)),
    );
    if (!tables.has("usage")) return null;
    const usage = db.prepare("SELECT node_id, invocations, last_used FROM usage").all();
    if (usage.length === 0) return null;
    const events = tables.has("events")
      ? (db
          .prepare(
            "SELECT ts, kind, node_id, payload FROM events WHERE node_id IS NOT NULL AND kind IN ('lookup', 'activation', 'invocation') ORDER BY ts",
          )
          .all()
          .map((row) => ({
            ts: String(row.ts),
            kind: String(row.kind),
            node_id: String(row.node_id),
            payload: row.payload === null ? null : String(row.payload),
          })) satisfies EventRow[])
      : [];
    const precision = measurePrecision(events);
    const out = new Map<string, SkillUse>();
    const ids = new Set([...usage.map((row) => String(row.node_id)), ...precision.keys()]);
    const byId = new Map(usage.map((row) => [String(row.node_id), row]));
    for (const id of ids) {
      const row = byId.get(id);
      const measured = precision.get(id);
      out.set(id, {
        invocations: Number(row?.invocations ?? 0) || 0,
        lastUsed: row?.last_used ? String(row.last_used) : null,
        offered: measured?.offered ?? 0,
        usedAfterOffer: measured?.used ?? 0,
      });
    }
    return out;
  } finally {
    db.close();
  }
}

export interface SkillRunRow {
  /** The transcript's own timestamp; empty when the record had none. */
  readonly ts: string;
  /** Claude Code's folder name for where the session ran, and the session's id. */
  readonly project: string;
  readonly session: string;
}

/**
 * The newest `limit` calls of one skill or agent the transcripts show, newest first. A row says
 * only that Claude called it: nothing in the index records how the session went afterwards.
 */
export function readSkillRuns(
  dbPath: string,
  nodeId: string,
  limit: number,
): ReadonlyArray<SkillRunRow> {
  const db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true, allowExtension: false });
  try {
    const hasEvents = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'events'")
      .get();
    if (hasEvents === undefined) return [];
    return db
      .prepare(
        "SELECT ts, payload FROM events WHERE node_id = ? AND kind = 'invocation' ORDER BY ts DESC, id DESC LIMIT ?",
      )
      .all(nodeId, limit)
      .map((row) => {
        const payload = row.payload === null ? null : String(row.payload);
        return {
          ts: String(row.ts),
          project: payloadField(payload, "project"),
          session: payloadField(payload, "session"),
        };
      });
  } finally {
    db.close();
  }
}
