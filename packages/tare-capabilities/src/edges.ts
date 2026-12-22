/**
 * Relationships between capabilities (`edges.py`). Two of the Python's five are built here:
 * `provided-by`, read off a plugin skill's own row, and `routes-to`, A names B in its file. The
 * shelving guard walks `routes-to` only: an orchestrator skill dispatches its sub-skills itself,
 * so they never appear in a transcript and would otherwise read as unused.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { decodeUtf8 } from "./frontmatter.ts";
import * as Store from "./store.ts";

const BUILT = ["provided-by", "routes-to"] as const;

interface Edge {
  readonly src: string;
  readonly dst: string;
  readonly type: (typeof BUILT)[number];
  readonly evidence: string;
}

const WORD = /[\p{L}\p{N}_]/u;

const isWord = (codePoint: number | undefined) =>
  codePoint !== undefined && WORD.test(String.fromCodePoint(codePoint));

const codePointBefore = (text: string, index: number) => {
  if (index <= 0) return undefined;
  const unit = text.charCodeAt(index - 1);
  const isLowSurrogate = unit >= 0xdc00 && unit <= 0xdfff && index >= 2;
  return text.codePointAt(isLowSurrogate ? index - 2 : index - 1);
};

/** Python's `\b`: a word character on exactly one side. JS's `\b` only knows ASCII words. */
const isBoundary = (text: string, index: number) =>
  isWord(codePointBefore(text, index)) !== isWord(text.codePointAt(index));

/** `re.search(rf"\b{re.escape(name)}\b", text)`. */
export function namesWholeWord(text: string, name: string) {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    if (isBoundary(text, at) && isBoundary(text, at + name.length)) return true;
  }
  return false;
}

const textOf = (value: unknown) => (typeof value === "string" ? value : "");

function providedBy(db: Store.Store): Edge[] {
  return db
    .prepare(
      "SELECT id, provider_plugin, marketplace FROM nodes WHERE kind = 'skill' AND provider_plugin IS NOT NULL AND provider_plugin != ''",
    )
    .all()
    .map((row) => {
      const plugin = textOf(row.provider_plugin);
      const marketplace = textOf(row.marketplace);
      return {
        src: String(row.id),
        dst: marketplace ? `plugin:${plugin}@${marketplace}` : `plugin:${plugin}`,
        type: "provided-by",
        evidence: `ships in ${plugin}`,
      };
    });
}

/**
 * `edges.build` for the two types above, leaving any other type in the table alone. The files
 * are read as UTF-8 with replacement, where the Python stops the whole build on one odd byte.
 */
export const build = Effect.fn("TareCapabilities.buildEdges")(function* (db: Store.Store) {
  const fs = yield* FileSystem.FileSystem;
  const nodes = yield* Store.attempt("buildEdges", () =>
    db
      .prepare("SELECT id, name, path FROM nodes")
      .all()
      .map((row) => ({ id: String(row.id), name: textOf(row.name), path: textOf(row.path) })),
  );
  const targets = nodes.filter((node) => node.name !== "");
  const edges = yield* Store.attempt("buildEdges", () => providedBy(db));
  for (const node of nodes) {
    if (!node.path) continue;
    const bytes = yield* fs.readFile(node.path).pipe(Effect.option);
    if (bytes._tag === "None") continue;
    const text = decodeUtf8(bytes.value);
    if (!text) continue;
    for (const target of targets) {
      if (target.id !== node.id && namesWholeWord(text, target.name)) {
        edges.push({
          src: node.id,
          dst: target.id,
          type: "routes-to",
          evidence: `body references '${target.name}'`,
        });
      }
    }
    yield* Effect.yieldNow;
  }
  yield* Store.attempt("buildEdges", () =>
    Store.transaction(db, () => {
      db.prepare("DELETE FROM edges WHERE type IN (?, ?)").run(...BUILT);
      const insert = db.prepare(
        "INSERT OR REPLACE INTO edges (src, dst, type, weight, evidence) VALUES (?, ?, ?, 1.0, ?)",
      );
      for (const edge of edges) insert.run(edge.src, edge.dst, edge.type, edge.evidence);
    }),
  );
  return edges.length;
});
