/**
 * A capability's free-text description reduced to a purpose line, a when-to-use line and a few
 * tags (`tag.py`), which is what lookup ranks against. One model call per description, cached by
 * content hash, so a second run costs nothing.
 */
import { sha256 } from "@noble/hashes/sha2";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { TAG_PROMPT_SIGNATURE } from "@t3tools/tare-library/promptSignatures";
import { isRecord } from "./python.ts";
import * as Store from "./store.ts";

/** The object the prompt asks for, for a caller whose model returns structured output. */
export const TagReply = Schema.Struct({
  purpose_line: Schema.String,
  when_to_use: Schema.String,
  tags: Schema.Array(Schema.String),
});

/** `tag.PROMPT_TEMPLATE`. Its first line is how mining knows the call was tare's own. */
export const tagPrompt = (name: string, description: string) => `${TAG_PROMPT_SIGNATURE}

Return ONLY a JSON object with exactly these keys:
  "purpose_line": one sentence saying what it does.
  "when_to_use":  one sentence saying when it should fire.
  "tags":         a list of 3-6 short lowercase keywords.

Capability name: ${name}
Description:
${description}
`;

/**
 * The model call: the prompt in, the reply out as text or as an already-parsed object, and none
 * for any failure. A failed call leaves the capability as it was.
 */
export type Ask = (prompt: string) => Effect.Effect<Option.Option<unknown>>;

export interface TagResult {
  readonly tagged: number;
  readonly cached: number;
  readonly failed: number;
}

interface TagFields {
  readonly purposeLine: string | null;
  readonly whenToUse: string | null;
  readonly tags: string | null;
}

export const contentHash = (name: string, description: string) =>
  Array.from(sha256(new TextEncoder().encode(`${name}\u0000${description}`)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

/**
 * `tag._extract_json`: the first balanced object in a reply. A model that adds a sentence after
 * the object, or nests one inside it, still gives a usable answer.
 */
export function extractJson(reply: string): unknown {
  const start = reply.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < reply.length; index++) {
    const ch = reply[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(reply.slice(start, index + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/**
 * `tag._normalise`. `tags` must be a list: a string there would be stored one character per tag
 * and look like a success. An empty purpose line would make the capability unfindable, so it
 * falls back to the name.
 */
export function normalise(reply: unknown, fallbackName: string): TagFields | null {
  const data = typeof reply === "string" ? extractJson(reply) : reply;
  if (!isRecord(data)) return null;
  const { purpose_line: purpose, when_to_use: when, tags } = data;
  if (typeof purpose !== "string" || typeof when !== "string") return null;
  if (!Array.isArray(tags) || !tags.every((tag): tag is string => typeof tag === "string")) {
    return null;
  }
  return {
    purposeLine: purpose.trim() || fallbackName,
    whenToUse: when.trim(),
    tags: tags
      .map((tag) => tag.trim())
      .filter(Boolean)
      .join(", "),
  };
}

const textOrNull = (value: unknown) =>
  value === null || value === undefined ? null : String(value);

/**
 * `tag.tag_all`, committed per new answer where the Python commits once at the end: an
 * interrupted run keeps every tag it already paid a model call for.
 */
export const tagAll = Effect.fn("TareCapabilities.tagAll")(function* (db: Store.Store, ask: Ask) {
  const nodes = yield* Store.attempt("tagAll", () =>
    db.prepare("SELECT id, name, desc_raw FROM nodes WHERE COALESCE(desc_raw, '') != ''").all(),
  );
  const fromCache = (digest: string) => {
    const hit = db
      .prepare("SELECT purpose_line, when_to_use, tags FROM tag_cache WHERE content_hash = ?")
      .get(digest);
    return hit
      ? ({
          purposeLine: textOrNull(hit.purpose_line),
          whenToUse: textOrNull(hit.when_to_use),
          tags: textOrNull(hit.tags),
        } satisfies TagFields)
      : null;
  };
  const setTags = (id: string, digest: string, fields: TagFields) =>
    db
      .prepare(
        "UPDATE nodes SET purpose_line = ?, when_to_use = ?, tags = ?, content_hash = ?, tag_source = 'claude' WHERE id = ?",
      )
      .run(fields.purposeLine, fields.whenToUse, fields.tags, digest, id);

  const pending = nodes.map((node) => {
    const name = String(node.name);
    const description = String(node.desc_raw);
    return { id: String(node.id), name, description, digest: contentHash(name, description) };
  });
  // Everything already paid for goes in with one commit; only a new answer gets its own.
  const uncached = yield* Store.attempt("tagAll", () =>
    Store.transaction(db, () =>
      pending.filter((node) => {
        const fields = fromCache(node.digest);
        if (fields !== null) setTags(node.id, node.digest, fields);
        return fields === null;
      }),
    ),
  );
  let cached = pending.length - uncached.length;
  let tagged = 0;
  let failed = 0;
  for (const node of uncached) {
    // Two capabilities with the same words share one answer.
    const earlier = yield* Store.attempt("tagAll", () => fromCache(node.digest));
    if (earlier !== null) {
      yield* Store.attempt("tagAll", () =>
        Store.transaction(db, () => setTags(node.id, node.digest, earlier)),
      );
      cached += 1;
      continue;
    }
    const reply = yield* ask(tagPrompt(node.name, node.description));
    const fields = reply._tag === "Some" ? normalise(reply.value, node.name) : null;
    if (fields === null) {
      failed += 1;
      continue;
    }
    tagged += 1;
    yield* Store.attempt("tagAll", () =>
      Store.transaction(db, () => {
        db.prepare(
          "INSERT OR REPLACE INTO tag_cache (content_hash, purpose_line, when_to_use, tags) VALUES (?, ?, ?, ?)",
        ).run(node.digest, fields.purposeLine, fields.whenToUse, fields.tags);
        setTags(node.id, node.digest, fields);
      }),
    );
  }
  return { tagged, cached, failed } satisfies TagResult;
});
