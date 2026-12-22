/** Claude Code transcript lines, as `swarm/persona.py` and `tare/reflect.py` read them. */
import { parseJsonObject } from "@t3tools/tare-library/format";

import { isObject, type Json, strip } from "./text.ts";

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

export const isTyped = (line: Json, said: string) => {
  if (line.isMeta || line.isSidechain) return false;
  const stripped = strip(said);
  return stripped !== "" && !NOT_TYPED_PREFIXES.some((prefix) => stripped.startsWith(prefix));
};

export const isAssistant = (line: Json) => line.type === "assistant" && !line.isSidechain;
