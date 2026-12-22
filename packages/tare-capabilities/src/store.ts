/**
 * tare's capability graph, `<home>/tare.db`, in the schema the Python tare created (`db.py`), so
 * both can use one file. Node has no implicit transactions: every write goes through
 * `transaction`, and nothing holds one open across an await.
 */
import * as NodeSqlite from "node:sqlite";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

/** `db.SCHEMA`, character for character: `sqlite_master.sql` then matches a Python-made file. */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS nodes (
    id              TEXT PRIMARY KEY,
    kind            TEXT NOT NULL,
    name            TEXT NOT NULL,
    path            TEXT,
    origin          TEXT,
    provider_plugin TEXT,
    marketplace     TEXT,
    upstream_ref    TEXT,
    update_command  TEXT,
    desc_raw        TEXT DEFAULT '',
    purpose_line    TEXT DEFAULT '',
    when_to_use     TEXT DEFAULT '',
    tags            TEXT DEFAULT '',
    est_tokens      INTEGER DEFAULT 0,
    bucket          TEXT,
    state           TEXT DEFAULT 'live',
    tag_source      TEXT,
    content_hash    TEXT,
    parse_error     TEXT
);

CREATE TABLE IF NOT EXISTS edges (
    src      TEXT NOT NULL,
    dst      TEXT NOT NULL,
    type     TEXT NOT NULL,
    weight   REAL DEFAULT 1.0,
    evidence TEXT,
    PRIMARY KEY (src, dst, type)
);

CREATE TABLE IF NOT EXISTS usage (
    node_id     TEXT PRIMARY KEY,
    invocations INTEGER DEFAULT 0,
    sessions    INTEGER DEFAULT 0,
    last_used   TEXT
);

CREATE TABLE IF NOT EXISTS events (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    ts      TEXT NOT NULL,
    kind    TEXT NOT NULL,
    node_id TEXT,
    payload TEXT
);

CREATE TABLE IF NOT EXISTS tag_cache (
    content_hash TEXT PRIMARY KEY,
    purpose_line TEXT,
    when_to_use  TEXT,
    tags         TEXT
);

CREATE INDEX IF NOT EXISTS idx_edges_src   ON edges(src);
CREATE INDEX IF NOT EXISTS idx_edges_dst   ON edges(dst);
CREATE INDEX IF NOT EXISTS idx_events_node ON events(node_id);

CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(
    name, purpose_line, when_to_use, tags, desc_raw
);
`;

/**
 * Python's `sqlite3.connect` default: how long a write waits for another process's lock. The wait
 * is synchronous in `node:sqlite` and holds the server's event loop, so only the background
 * rebuild takes it.
 */
const BUSY_TIMEOUT_MS = 5000;

/** The longest a call a person or an agent is waiting on may hold the event loop for a lock. */
export const INTERACTIVE_BUSY_TIMEOUT_MS = 150;

export type Store = NodeSqlite.DatabaseSync;

export class CapabilityStoreError extends Schema.TaggedError<CapabilityStoreError>()(
  "CapabilityStoreError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `tare's capability index could not be read or written (${this.operation}).`;
  }
}

/** `paths.db_path`: `tare.db`, or the older `harness.db` when it is the only one there. */
const databasePath = Effect.fn("TareCapabilities.databasePath")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const current = path.join(home, "tare.db");
  const legacy = path.join(home, "harness.db");
  const exists = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  return !(yield* exists(current)) && (yield* exists(legacy)) ? legacy : current;
});

/** `db.connect`: opens the graph, creating the file and any missing table. Closed with the scope. */
export const open = Effect.fn("TareCapabilities.openStore")(function* (
  home: string,
  options?: { readonly busyTimeoutMs?: number },
) {
  const fs = yield* FileSystem.FileSystem;
  const file = yield* databasePath(home);
  yield* fs
    .makeDirectory(home, { recursive: true })
    .pipe(Effect.mapError((cause) => new CapabilityStoreError({ operation: "open", cause })));
  return yield* Effect.acquireRelease(
    Effect.try({
      try: () => {
        const db = new NodeSqlite.DatabaseSync(file, {
          timeout: options?.busyTimeoutMs ?? BUSY_TIMEOUT_MS,
          allowExtension: false,
        });
        try {
          db.exec(SCHEMA);
        } catch (cause) {
          db.close();
          throw cause;
        }
        return db;
      },
      catch: (cause) => new CapabilityStoreError({ operation: "open", cause }),
    }),
    (db) => Effect.sync(() => db.close()),
  );
});

/**
 * One write transaction. `IMMEDIATE` takes the write lock up front, where the busy timeout
 * applies; a deferred one fails at once when a reader has to upgrade under another writer.
 */
export function transaction<A>(db: Store, body: () => A): A {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = body();
    db.exec("COMMIT");
    return out;
  } catch (cause) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw cause;
  }
}

/** Synchronous database work as an effect that fails with `CapabilityStoreError`. */
export const attempt = <A>(operation: string, body: () => A) =>
  Effect.try({
    try: body,
    catch: (cause) => new CapabilityStoreError({ operation, cause }),
  });

const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;

const isBusy = (error: CapabilityStoreError) => {
  const cause: unknown = error.cause;
  if (typeof cause !== "object" || cause === null || !("errcode" in cause)) return false;
  // The low byte is the primary code; the rest says which kind of busy it was.
  const code = Number(cause.errcode) & 0xff;
  return code === SQLITE_BUSY || code === SQLITE_LOCKED;
};

/**
 * One write transaction on a connection opened with `INTERACTIVE_BUSY_TIMEOUT_MS`. While another
 * process holds the lock it tries again between sleeps, about as long as Python's five seconds in
 * all, and the event loop is free in between.
 */
export const write = <A>(db: Store, operation: string, body: () => A) =>
  attempt(operation, () => transaction(db, body)).pipe(
    Effect.retry({ while: isBusy, schedule: Schedule.spaced("100 millis"), times: 20 }),
  );
