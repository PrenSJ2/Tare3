/** Claude Code transcript lines, as `swarm/persona.py` and `tare/reflect.py` read them. */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { parseJsonObject } from "@t3tools/tare-library/format";
import { isCarryOn } from "@t3tools/tare-library/promptSignatures";

import { isObject, type Json, strip, text } from "./text.ts";

/** Enough of a transcript to hold the first records, where a session says where it ran. */
const HEAD_BYTES = 256 * 1024;
const CWD_LINES = 50;

/** Typed text that is not the developer speaking: command plumbing, notices, skill bodies. */
const NOT_TYPED_PREFIXES = [
  "<",
  "Base directory for this skill",
  "[Request interrupted",
  "Caveat:",
  "This session is being continued",
];

export const transcriptLines = (content: string) =>
  content.split(/\r?\n|\r/).flatMap((line) => {
    const value = parseJsonObject(line);
    return value ? [value] : [];
  });

/** `_text_of(message.content)`. */
export const messageText = (line: Json) => {
  const content = isObject(line.message) ? line.message.content : undefined;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isObject)
    .filter((block) => block.type === "text")
    .map((block) => (typeof block.text === "string" ? block.text : ""))
    .join("\n");
};

// Tare3 sends app notes ahead of the typed text as their own `<external_KEY>` blocks.
const APP_NOTE = /^<external_([\w.-]+)[^>]*>[\s\S]*<\/external_\1>$/;

const typedContent = (line: Json) => {
  const content = isObject(line.message) ? line.message.content : undefined;
  if (!Array.isArray(content)) return messageText(line);
  return content
    .filter(isObject)
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => text(block.text))
    .filter((said) => !APP_NOTE.test(said))
    .join("\n");
};

/**
 * What the developer typed in a user record, or `""` when the record is not the developer
 * speaking. The supervisor's carry-on message is a user turn too, and is never the developer.
 */
export const typedText = (line: Json) => {
  if (line.isMeta || line.isSidechain) return "";
  const said = typedContent(line);
  const stripped = strip(said);
  if (NOT_TYPED_PREFIXES.some((prefix) => stripped.startsWith(prefix))) return "";
  return isCarryOn(stripped) ? "" : said;
};

export const isAssistant = (line: Json) => line.type === "assistant" && !line.isSidechain;

/** Each directory a session's first records say it ran in, in the order they say it. */
export const sessionCwds = Effect.fn("TareLearner.sessionCwds")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const opened = yield* fs.open(file, { flag: "r" });
  const bytes = yield* opened.readAlloc(HEAD_BYTES);
  const content = new TextDecoder().decode(Option.getOrElse(bytes, () => new Uint8Array()));
  const found = new Set<string>();
  for (const line of transcriptLines(content.split("\n").slice(0, CWD_LINES).join("\n"))) {
    if (text(line.cwd)) found.add(text(line.cwd));
  }
  return [...found];
}, Effect.scoped);
