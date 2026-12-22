import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import { FIXTURES, golden } from "../test/golden.ts";
import { conversation, type Turn, turnsFromClaudeTranscript } from "./conversation.ts";

const transcriptTurns = Effect.gen(function* () {
  const path = yield* Path.Path;
  return yield* turnsFromClaudeTranscript(path.join(FIXTURES, "transcript.jsonl"));
});

describe("the conversation the reviewer is shown", () => {
  it.effect("reads a Claude Code transcript into turns, tool calls and results included", () =>
    Effect.gen(function* () {
      const turns = yield* transcriptTurns;
      expect(turns.map((turn) => [turn.role, turn.text, turn.at])).toEqual(golden.turns);
      expect(yield* turnsFromClaudeTranscript("/nowhere/at/all.jsonl")).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps the opening request and the newest turns that fit the budget", () =>
    Effect.gen(function* () {
      const fromTranscript = yield* transcriptTurns;
      for (const { turns, last_message, opening, tail } of golden.conversation) {
        const given =
          turns?.map(([role, unit, count]): Turn => ({
            role,
            text: unit.repeat(count),
            at: null,
          })) ?? fromTranscript;
        expect(conversation(given, last_message), JSON.stringify(turns)).toEqual({ opening, tail });
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
