/**
 * What the reviewer is shown of a conversation (`supervisor.conversation`): the developer's
 * opening request and the newest stretch of turns, tool calls included. Without the calls an
 * ending is misread: a session that said "I'll add it", then added it, reads as one that
 * announced a step and stopped.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import {
  collapse,
  head,
  isRecord,
  len,
  pythonJsonAscii,
  pythonStr,
  strip,
  tail,
  truthy,
} from "./python.ts";

export interface Turn {
  /** `DEVELOPER` is anything the session was told, by the developer or on their behalf. */
  readonly role: "DEVELOPER" | "ASSISTANT" | "TOOL";
  readonly text: string;
  readonly at: string | null;
}

export const OPENING_CHARS = 2500;
export const TAIL_CHARS = 14_000;
const TOOL_CALL_CHARS = 240;
const TOOL_RESULT_CHARS = 300;

/** `_tool_call`: the tool and the argument that says what it was pointed at. */
export function toolCallLine(name: string | null, input: unknown): string {
  const args = truthy(input) ? input : {};
  const shown = isRecord(args)
    ? ([args.command, args.file_path, args.pattern, args.description].find(truthy) ??
      pythonJsonAscii(args))
    : args;
  return `${name || "tool"}: ${head(collapse(pythonStr(shown)), TOOL_CALL_CHARS)}`;
}

/** `_tool_result`: the start of what a call gave back. */
export function toolResultLine(content: unknown, isError: boolean): string {
  const joined = Array.isArray(content)
    ? content
        .filter(isRecord)
        .map((block) => pythonStr(block.text ?? ""))
        .join(" ")
    : content;
  const shown = head(collapse(truthy(joined) ? pythonStr(joined) : ""), TOOL_RESULT_CHARS);
  return `${isError ? "ERROR " : ""}${shown}` || "(no output)";
}

/** A tool call's line once its result is in. */
export const withToolResult = (call: string, result: string) => `${call}\n  -> ${result}`;

/** `supervisor.conversation`: the opening request, and as many of the newest turns as fit. */
export function conversation(
  turns: ReadonlyArray<Turn>,
  lastMessage = "",
): { readonly opening: string; readonly tail: string } {
  const last = strip(lastMessage);
  // The final message can reach the supervisor before it reaches the record of the conversation.
  const all =
    last && !turns.slice(-3).some((turn) => turn.role === "ASSISTANT" && turn.text === last)
      ? [...turns, { role: "ASSISTANT" as const, text: last, at: null }]
      : turns;
  const opening = head(all.find((turn) => turn.role === "DEVELOPER")?.text ?? "", OPENING_CHARS);
  const picked: string[] = [];
  let budget = TAIL_CHARS;
  for (const turn of all.toReversed()) {
    const chunk = `${turn.role}: ${turn.text}`;
    const size = len(chunk);
    if (size > budget) {
      if (picked.length === 0) picked.push(`${turn.role}: ...${tail(turn.text, budget)}`);
      break;
    }
    picked.push(chunk);
    budget -= size;
  }
  return { opening, tail: picked.toReversed().join("\n\n") };
}

/** The session's last words, for the reading that stands in when the reviewer gave none. */
export const lastAssistantText = (turns: ReadonlyArray<Turn>) =>
  turns.findLast((turn) => turn.role === "ASSISTANT")?.text ?? "";

// What a Claude Code transcript records as a user turn that the developer did not type.
const NOT_TYPED = [
  "<",
  "Base directory for this skill",
  "[Request interrupted",
  "Caveat:",
  "This session is being continued",
];

const textOf = (content: unknown) =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .filter((block) => isRecord(block) && block.type === "text")
          .map((block) => pythonStr(block.text ?? ""))
          .join("\n")
      : "";

/** `supervisor.turns_at` with tools: the turns of a Claude Code transcript's text. */
export function turnsFromClaudeTranscriptText(transcript: string): Turn[] {
  const turns: Turn[] = [];
  const pending = new Map<string, number>();
  for (const line of transcript.split("\n")) {
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(record) || truthy(record.isSidechain)) continue;
    const at = typeof record.timestamp === "string" ? record.timestamp : null;
    const content = isRecord(record.message) ? record.message.content : undefined;
    const text = strip(textOf(content));
    if (record.type === "assistant" && text) {
      turns.push({ role: "ASSISTANT", text, at });
    } else if (
      record.type === "user" &&
      text &&
      !truthy(record.isMeta) &&
      !NOT_TYPED.some((prefix) => text.startsWith(prefix))
    ) {
      turns.push({ role: "DEVELOPER", text, at });
    }
    for (const block of Array.isArray(content) ? content.filter(isRecord) : []) {
      if (record.type === "assistant" && block.type === "tool_use") {
        pending.set(pythonStr(block.id), turns.length);
        const name = typeof block.name === "string" ? block.name : null;
        turns.push({ role: "TOOL", text: toolCallLine(name, block.input), at });
      } else if (record.type === "user" && block.type === "tool_result") {
        const id = pythonStr(block.tool_use_id);
        const index = pending.get(id);
        const call = index === undefined ? undefined : turns[index];
        if (index === undefined || call === undefined) continue;
        pending.delete(id);
        turns[index] = {
          ...call,
          text: withToolResult(call.text, toolResultLine(block.content, truthy(block.is_error))),
        };
      }
    }
  }
  return turns;
}

/** The turns of a Claude Code transcript on disk; none when it cannot be read. */
export const turnsFromClaudeTranscript = Effect.fn("TareSupervisor.turnsFromClaudeTranscript")(
  function* (path: string) {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readFile(path).pipe(
      Effect.map((bytes) => turnsFromClaudeTranscriptText(new TextDecoder().decode(bytes))),
      Effect.orElseSucceed((): Turn[] => []),
    );
  },
);
