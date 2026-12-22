import { describe, expect, it } from "@effect/vitest";

import { golden, PYTHON_COMMAND_LINES, pythonGolden } from "../test/golden.ts";
import * as Approach from "./approach.ts";
import {
  ENDING_ANSWERS,
  ENDING_REPLIES,
  historyLines,
  lastObject,
  nextReply,
  readEnding,
  repeats,
} from "./ending.ts";

describe("the ending judge's answer", () => {
  it("uses the Python's sentences, in Tare3's words where they named its command line", () => {
    expect({
      APPROACHES: Approach.APPROACHES,
      APPROACH_LINES: Approach.APPROACH_LINES,
      LEARN_LINE: Approach.LEARN_LINE,
      FAN_OUT_LINE: Approach.FAN_OUT_LINE,
      CLOSE_LINE: Approach.CLOSE_LINE,
      ENDING_REPLIES,
      ENDING_ANSWERS,
    }).toEqual({
      APPROACHES: golden.constants.APPROACHES,
      APPROACH_LINES: golden.constants.APPROACH_LINES,
      LEARN_LINE: golden.constants.LEARN_LINE,
      FAN_OUT_LINE: golden.constants.FAN_OUT_LINE,
      CLOSE_LINE: golden.constants.CLOSE_LINE,
      ENDING_REPLIES: golden.constants.ENDING_REPLIES,
      ENDING_ANSWERS: golden.constants.ENDING_ANSWERS,
    });
    for (const { prompt, name, line, text } of golden.with_approach) {
      expect([Approach.approachLine(name), Approach.withApproach(prompt, name)], name).toEqual([
        line,
        text,
      ]);
    }
  });

  it("differs from the Python only where it named a command line Tare3 does not have", () => {
    const python = JSON.stringify(pythonGolden.constants);
    const native = JSON.stringify([
      Approach.APPROACH_LINES,
      Approach.LEARN_LINE,
      Approach.CLOSE_LINE,
    ]);
    for (const [pythonSentence, nativeSentence] of PYTHON_COMMAND_LINES) {
      expect(python).toContain(JSON.stringify(pythonSentence).slice(1, -1));
      expect(native).toContain(JSON.stringify(nativeSentence).slice(1, -1));
    }
    expect(native).not.toMatch(/swarm |tare propose|tare remember/);
  });

  it("is the last JSON object in its output, normalised as the Python does", () => {
    for (const { output, last_object, said } of golden.ending) {
      expect(lastObject(output), output).toEqual(last_object);
      const expected = said && {
        answer: said.answer,
        why: said.why,
        approach: said.approach,
        reply: said.reply,
        ...(said.items
          ? {
              items: said.items.map(({ agenda_id, ...item }) => ({
                ...item,
                ...(agenda_id === undefined ? {} : { agendaId: agenda_id }),
              })),
            }
          : {}),
      };
      expect(readEnding(output), output).toEqual(expected);
    }
  });

  it("moves a session on to the next items", () => {
    for (const { items, why, reply } of golden.next_reply) {
      expect(nextReply(items, why)).toBe(reply);
    }
  });

  it("shows the judge what it already said, and catches a third repeat", () => {
    expect(historyLines(golden.history.told)).toBe(golden.history.text);
    for (const { why, told, repeats: expected } of golden.repeats) {
      expect(repeats(why, told), why).toBe(expected);
    }
  });
});
