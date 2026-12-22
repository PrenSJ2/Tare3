/**
 * Search over findings (the Python's `brain.reindex` and `brain.recall`). The files are the truth;
 * `findings` and `findings_fts` in tare's index are a rebuild of them, redone when a finding's
 * file changed. Preferences are never indexed.
 */
import * as NodeSqlite from "node:sqlite";

import type { Finding } from "./format.ts";
import type { Loaded } from "./memoryCache.ts";

const SUPERSEDED_WEIGHT = 0.4;
const OUT_OF_SCOPE_WEIGHT = 0.7;
// The wait is synchronous, so it is kept short: the Python and the capability index hold their
// own connections to this file, and a search that meets a lock finds nothing and is tried again.
const BUSY_TIMEOUT_MS = 250;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS findings (
  name TEXT PRIMARY KEY, scope TEXT, confidence TEXT, summary TEXT, body TEXT,
  tools TEXT, projects TEXT, tags TEXT, superseded_by TEXT, path TEXT
);
CREATE VIRTUAL TABLE IF NOT EXISTS findings_fts USING fts5(name, summary, body, tools, tags, projects);
`;

export interface Recalled {
  readonly name: string;
  readonly scope: string;
  readonly confidence: string;
  readonly summary: string;
  readonly supersededBy: string | null;
  readonly path: string;
  readonly score: number;
  /** False for another project's finding: it is still returned, ranked down. */
  readonly inScopeHere: boolean;
}

/** What the index was last built from: any finding added, removed or rewritten changes it. */
export const signature = (findings: ReadonlyArray<Loaded<Finding>>) =>
  findings.map((f) => `${f.path}\u0000${f.mtimeMs}`).join("\u0001");

/** `lookup._fts_query`: every token quoted and OR'd, so `AND` or `NOT` in a query is a word. */
const ftsQuery = (query: string) =>
  (query.toLowerCase().match(/[A-Za-z0-9]+/g) ?? []).map((token) => `"${token}"`).join(" OR ");

const open = (dbPath: string) =>
  new NodeSqlite.DatabaseSync(dbPath, { timeout: BUSY_TIMEOUT_MS, allowExtension: false });

/** `brain.reindex`: both tables emptied and refilled from `findings`. */
export function reindex(dbPath: string, findings: ReadonlyArray<Loaded<Finding>>): void {
  const db = open(dbPath);
  try {
    db.exec(SCHEMA);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("DELETE FROM findings; DELETE FROM findings_fts;");
      const row = db.prepare(
        "INSERT INTO findings (name,scope,confidence,summary,body,tools,projects,tags,superseded_by,path)" +
          " VALUES (?,?,?,?,?,?,?,?,?,?)",
      );
      const fts = db.prepare(
        "INSERT INTO findings_fts (name,summary,body,tools,tags,projects) VALUES (?,?,?,?,?,?)",
      );
      for (const { item: f, path } of findings) {
        row.run(
          f.name,
          f.scope,
          f.confidence,
          f.summary,
          f.body,
          f.tools.join(","),
          f.projects.join(","),
          f.tags.join(","),
          f.supersededBy,
          path,
        );
        fts.run(
          f.name.replaceAll("-", " "),
          f.summary,
          f.body,
          f.tools.join(" "),
          f.tags.join(" "),
          f.projects.join(" "),
        );
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    db.close();
  }
}

/**
 * `brain.recall`: findings matching `query`, most relevant first. `project` hides nothing: a
 * finding from another project still appears, weighted down, because a search that withholds
 * something the developer wrote is the failure recall exists to fix.
 */
export function recall(
  dbPath: string,
  query: string,
  options: { readonly project: string | null; readonly limit: number },
): Recalled[] {
  const expression = ftsQuery(query);
  if (!expression) return [];
  const db = open(dbPath);
  try {
    const rows = db
      .prepare(
        "SELECT f.name, f.scope, f.confidence, f.summary, f.superseded_by, f.path, f.projects," +
          " bm25(findings_fts) AS raw" +
          " FROM findings_fts JOIN findings f ON f.name = REPLACE(findings_fts.name, ' ', '-')" +
          " WHERE findings_fts MATCH ? ORDER BY raw LIMIT ?",
      )
      .all(expression, options.limit * 3);
    const { project } = options;
    return rows
      .map((row): Recalled => {
        const scope = String(row.scope ?? "");
        const path = String(row.path ?? "");
        const supersededBy = row.superseded_by ? String(row.superseded_by) : null;
        const inScopeHere =
          scope === "universal" ||
          scope === "tool" ||
          project === null ||
          path.includes(project) ||
          String(row.projects ?? "")
            .split(",")
            .includes(project);
        return {
          name: String(row.name),
          scope,
          confidence: String(row.confidence ?? ""),
          summary: String(row.summary ?? ""),
          supersededBy,
          path,
          score:
            -Number(row.raw) *
            (supersededBy ? SUPERSEDED_WEIGHT : 1) *
            (inScopeHere ? 1 : OUT_OF_SCOPE_WEIGHT),
          inScopeHere,
        };
      })
      .toSorted((a, b) => b.score - a.score)
      .slice(0, options.limit);
  } finally {
    db.close();
  }
}
